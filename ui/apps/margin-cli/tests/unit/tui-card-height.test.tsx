import { Text } from "ink";
import { cleanup, render } from "ink-testing-library";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../src/tui/app.js";
import { ChatController } from "../../src/tui/controller.js";
import { safeCommand } from "../../src/tui/clean-view.js";
import { FAST, QUIET, SEEN, fakeChat, tick, type TurnApi } from "../helpers/tui-fake.js";

afterEach(cleanup);

interface Mounted {
  c: ChatController;
  view: ReturnType<typeof render>;
  decisions: boolean[];
  rows: number;
}

/** A turn that asks to run `command`; the screen is `rows` x `columns`; the line "go" was sent, so the card is up. */
async function mount(command: string, opts: { flagged?: string | null; folder?: string; rows?: number; columns?: number; before?: (api: TurnApi) => void; extra?: ReactNode } = {}): Promise<Mounted> {
  const decisions: boolean[] = [];
  const fake = fakeChat(async (api) => {
    api.emit({ arguments: JSON.stringify({ command: "x" }), event: "tool_call", id: "c1", name: "exec_shell_command" });
    opts.before?.(api);
    decisions.push(await api.gate.review(command, opts.folder ?? "/work", 60, api.signal, opts.flagged ?? null));

    return 0;
  });
  const c = new ChatController(fake.chat, FAST);
  const view = render(<App controller={c} extraLive={opts.extra} />);
  const rows = opts.rows ?? 24;

  Object.defineProperty(view.stdout, "rows", { configurable: true, value: rows });
  Object.defineProperty(view.stdout, "columns", { configurable: true, value: opts.columns ?? 80 });
  view.stdout.emit("resize");

  for (const ch of ["g", "o", "\r"]) {
    view.stdin.write(ch);
    await tick();
  }

  await tick(150);

  return { c, decisions, rows, view };
}

/** the rows of the live part of the screen (everything after the "you  go" line, which was written to the scrollback) */
function live(view: ReturnType<typeof render>): string[] {
  const lines = (view.lastFrame() ?? "").split("\n");

  return lines.slice(lines.findIndex((l) => l.includes("you  go")) + 1);
}

const press = async (m: Mounted, text: string, wait = SEEN + 60): Promise<void> => {
  m.view.stdin.write(text);
  await tick(wait);
};

/** the body rows of the card as drawn (border and row numbers stripped) */
function body(view: ReturnType<typeof render>): string[] {
  const lines = live(view);
  const title = lines.findIndex((l) => l.includes("run this command?"));
  const end = lines.findIndex((l, i) => i > title && /^[│\s]*(lines \d+-|\[y\]|y and a|\[space\]|reading|terminal too)/.test(l));

  return lines.slice(title + 1, end < 0 ? undefined : end).map((l) => l.replace(/^[│\s]*\d*\s*\|\s?/, "").replace(/^[│\s]+/, "").replace(/[\s│]+$/, ""));
}

/** turns every page, checking the live part fits the window each time; returns the body rows of every page, in order */
async function pageThrough(m: Mounted): Promise<string> {
  const pages: string[][] = [];

  for (let i = 0; i < 60; i++) {
    expect(live(m.view).length).toBeLessThanOrEqual(m.rows - 1);
    pages[m.c.getState().approval?.page ?? 0] = body(m.view);

    const a = m.c.getState().approval;

    if (a === null || a.pages === 1 || a.seen.length >= a.pages) break;

    await press(m, " ");
  }

  return pages.map((p) => p.join("")).join("");
}

describe("the card never grows taller than the window", () => {
  it("a 2000-character flagged line (model controlled) is paged, not wrapped over the command", async () => {
    const flagged = `it names path(s) outside your working folder: /${"a".repeat(2000)}`;
    const m = await mount("rm -rf /etc/x", { flagged });

    expect(live(m.view).length).toBeLessThanOrEqual(m.rows - 1);
    expect((m.view.lastFrame() ?? "")).toContain("run this command?");
    expect((m.view.lastFrame() ?? "")).toContain("rm -rf /etc/x");
    expect(m.c.getState().approval?.pages).toBeGreaterThan(1);

    const all = await pageThrough(m);

    expect(all).toContain("a".repeat(2000));
    await tick(QUIET + 100);
    expect(m.c.getState().approval?.armed).toBe(true);
    await press(m, "n");
    await m.c.idle();
    expect(m.decisions).toEqual([false]);
  });

  it("a 2000-character folder line likewise", async () => {
    const m = await mount("ls", { folder: `/w/${"d".repeat(2000)}` });

    expect(m.c.getState().approval?.pages).toBeGreaterThan(1);
    expect(await pageThrough(m)).toContain("d".repeat(2000));
    m.c.interrupt();
    await m.c.idle();
  });

  it.each([
    ["wide emoji", "✅".repeat(600) + " && echo HEAD_END"],
    ["CJK", "日本語".repeat(300)],
    ["combining marks", "é".repeat(3000)],
    ["emoji in the 2600 block and flags", "☀️⌚🌀🇬🇭".repeat(150)],
  ])("%s: counted rows are drawn rows", async (_name, command) => {
    const m = await mount(command);

    expect(m.c.getState().approval?.pages).toBeGreaterThan(1);
    await pageThrough(m);
    m.c.interrupt();
    await m.c.idle();
  });

  it("a narrow terminal still fits; one too small to draw the card never arms, and n still refuses", async () => {
    const narrow = await mount("echo " + "x".repeat(200), { columns: 24 });

    await pageThrough(narrow);
    narrow.c.interrupt();
    await narrow.c.idle();

    const short = await mount("ls", { rows: 9 });

    expect(short.view.lastFrame()).toContain("too small");
    expect(short.c.getState().approval?.blocked).toBe(true);
    await press(short, "n");
    await short.c.idle();

    const tiny = await mount("ls", { columns: 8 });

    expect(tiny.c.getState().approval?.blocked).toBe(true);
    await tick(QUIET + SEEN + 200);
    expect(tiny.c.getState().approval?.armed).toBe(false);
    await press(tiny, "y");
    expect(tiny.decisions).toEqual([]);
    await press(tiny, "n");
    await tiny.c.idle();
    expect(tiny.decisions).toEqual([false]);
  });

  it("the measured height is a safety net: rows the arithmetic could not know about block the keys, and n works", async () => {
    const m = await mount(Array.from({ length: 40 }, (_, i) => `step-${i}`).join("\n"), { extra: <Text>{Array.from({ length: 12 }, (_, i) => `extra ${i}`).join("\n")}</Text> });

    for (let i = 0; i < 30 && m.c.getState().approval !== null; i++) await press(m, " ");
    await tick(QUIET + SEEN + 200);
    expect(m.c.getState().approval?.armed).toBe(false);
    expect(m.view.lastFrame()).toContain("too small");
    await press(m, "y");
    expect(m.decisions).toEqual([]);
    await press(m, "n");
    await m.c.idle();
    expect(m.decisions).toEqual([false]);
  });

  it("a 4000-character live line above the card is cut to one row, so a legitimate command can still be approved", async () => {
    const m = await mount("npm test", { before: (api) => api.emit({ event: "error", message: "boom ".repeat(800) }) });

    expect(live(m.view).length).toBeLessThanOrEqual(m.rows - 1);
    await tick(QUIET + SEEN + 200);
    expect(m.c.getState().approval?.blocked).toBe(false);
    expect(m.c.getState().approval?.armed).toBe(true);
    await press(m, "y");
    await m.c.idle();
    expect(m.decisions).toEqual([true]);
  });
});

describe("keys while the card is on screen", () => {
  it("Esc refuses at any time, also while paging and before the keys are armed", async () => {
    const m = await mount(Array.from({ length: 60 }, (_, i) => `step-${i}`).join("\n"));

    expect(m.c.getState().approval?.pages).toBeGreaterThan(1);
    expect(m.c.getState().approval?.armed).toBe(false);
    await press(m, "\x1b", 120);
    await m.c.idle();
    expect(m.decisions).toEqual([false]);
  });

  it("a resize to fewer rows while armed pages the card again and disarms it", async () => {
    const m = await mount("echo " + "x".repeat(100) + "\n".repeat(10) + "end", { rows: 40 });

    await tick(QUIET + SEEN + 200);
    expect(m.c.getState().approval?.pages).toBe(1);
    expect(m.c.getState().approval?.armed).toBe(true);
    Object.defineProperty(m.view.stdout, "rows", { configurable: true, value: 12 });
    m.view.stdout.emit("resize");
    await tick(120);
    expect(m.c.getState().approval?.pages).toBeGreaterThan(1);
    expect(m.c.getState().approval?.armed).toBe(false);
    expect(live(m.view).length).toBeLessThanOrEqual(11);
    await press(m, "y");
    expect(m.decisions).toEqual([]);
    m.c.interrupt();
    await m.c.idle();
  });
});

describe("the command is shown so that two different commands never look the same", () => {
  it("a real newline and a typed backslash-n render differently", () => {
    expect(safeCommand("echo hi\nrm -rf ~")).not.toBe(safeCommand("echo hi\\nrm -rf ~"));
    expect(safeCommand("a\\x1bb")).not.toBe(safeCommand("a\x1bb"));
    // sh treats a lone carriage return as an ordinary character, not as a line break
    expect(safeCommand("a\rb")).not.toBe(safeCommand("a\nb"));
    expect(safeCommand("a\rb")).toBe("a\\rb");
    expect(safeCommand("a\r\nb")).toBe("a\nb");
  });

  it("each real line is its own numbered row, and a backslash is doubled", async () => {
    const m = await mount("echo hi\nrm -rf ~\necho a\\nb");
    const frame = m.view.lastFrame() ?? "";

    expect(frame).toMatch(/1 \| echo hi/);
    expect(frame).toMatch(/2 \| rm -rf ~/);
    expect(frame).toMatch(/3 \| echo a\\\\nb/);
    m.c.interrupt();
    await m.c.idle();
  });
});
