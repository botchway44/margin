import { PassThrough } from "node:stream";
import { cleanup, render } from "ink-testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { KeyReader } from "../../src/tui/key-reader.js";
import { App } from "../../src/tui/app.js";
import { ChatController } from "../../src/tui/controller.js";
import { wrapCommand, pageCount } from "../../src/tui/paging.js";
import { QUIET, armCard, fakeChat, tick, type TurnApi } from "../helpers/tui-fake.js";

afterEach(cleanup);

const shellCall = { arguments: JSON.stringify({ command: "npm test" }), event: "tool_call", id: "c1", name: "exec_shell_command" };

function asking(command: string, decisions: boolean[], again = false) {
  return fakeChat(async (api: TurnApi) => {
    api.emit(shellCall);
    decisions.push(await api.gate.review(command, "/work", 60, api.signal));
    if (again) decisions.push(await api.gate.review(command, "/work", 60, api.signal));

    return 0;
  });
}

describe("the quiet period before keys count (type-ahead)", () => {
  it("keys right after the card is created and during the quiet period do not approve; one after it does", async () => {
    const decisions: boolean[] = [];
    const c = new ChatController(asking("ls", decisions).chat, { quietMs: 100 });

    c.submit("go");
    await tick();

    const id = c.getState().approval?.id ?? -1;

    expect(c.pressApprovalKey("y")).toBe(false);
    c.layoutApproval(id, 1);
    expect(c.pressApprovalKey("y")).toBe(false);
    await tick(50);
    c.noteKey();
    expect(c.pressApprovalKey("y")).toBe(false);
    // the key at 50 ms restarted the wait: 100 ms after the layout it is still not armed
    await tick(70);
    expect(c.getState().approval?.armed).toBe(false);
    expect(c.pressApprovalKey("y")).toBe(false);
    await tick(80);
    expect(c.getState().approval?.armed).toBe(true);
    expect(decisions).toEqual([]);
    expect(c.pressApprovalKey("y")).toBe(true);
    await c.idle();
    expect(decisions).toEqual([true]);
  });
});

describe("a long command is shown whole before y or a can work", () => {
  it("wraps a command to the width and cuts it into pages that together are the whole command", () => {
    const command = Array.from({ length: 60 }, (_, i) => `token-${String(i).padStart(2, "0")}`).join("\\n");
    const lines = wrapCommand(command, 40);

    expect(lines.every((l) => l.length <= 40)).toBe(true);
    expect(lines.join("")).toBe(command);
    expect(pageCount(lines.length, 8)).toBe(Math.ceil(lines.length / 8));
    expect(pageCount(3, 8)).toBe(1);
  });

  it("keys do not count until the last page was viewed, then the quiet period", async () => {
    const decisions: boolean[] = [];
    const c = new ChatController(asking("x".repeat(500), decisions).chat, { quietMs: QUIET });

    c.submit("go");
    await tick();

    const id = c.getState().approval?.id ?? -1;

    c.layoutApproval(id, 3);
    await tick(QUIET + 60);
    expect(c.getState().approval?.armed).toBe(false);
    expect(c.pressApprovalKey("y")).toBe(false);
    c.turnPage(1);
    await tick(QUIET + 60);
    expect(c.pressApprovalKey("y")).toBe(false);
    c.turnPage(1);
    c.turnPage(1);
    expect(c.getState().approval).toMatchObject({ page: 2, furthest: 2 });
    expect(c.pressApprovalKey("y")).toBe(false);
    await tick(QUIET + 60);
    expect(c.pressApprovalKey("y")).toBe(true);
    await c.idle();
    expect(decisions).toEqual([true]);
  });

  it("on screen: an overflowing command shows 'hidden' and a page key, y is ignored until every page was seen, and the clock stops", async () => {
    const command = Array.from({ length: 60 }, (_, i) => `token-${String(i).padStart(2, "0")}`).join("\n");
    const decisions: boolean[] = [];
    const fake = asking(command, decisions);
    const c = new ChatController(fake.chat, { quietMs: QUIET });
    const view = render(<App controller={c} />);

    Object.defineProperty(view.stdout, "rows", { value: 16 });
    view.stdout.emit("resize");
    view.stdin.write("g");
    await tick();
    view.stdin.write("o");
    await tick();
    view.stdin.write("\r");
    await tick(150);

    // the pages of the card, by their "lines a-b of N" header; together they must be the whole command
    const pages = new Map<number, string>();
    const collect = (): void => {
      const rowsOfFrame = (view.lastFrame() ?? "").split("\n");
      const title = rowsOfFrame.findIndex((r) => r.includes("run this command?"));
      const header = rowsOfFrame.findIndex((r) => /lines \d+-\d+ of/.test(r));
      const from = Number(/lines (\d+)-/.exec(rowsOfFrame[header] ?? "")?.[1] ?? 0);

      pages.set(from, rowsOfFrame.slice(title + 1, header).map((r) => r.replace(/^[│\s]+|[│\s]+$/g, "")).join(""));
    };
    const whole = (): string => [...pages.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]).join("");

    expect(view.lastFrame()).toMatch(/hidden/);
    expect(view.lastFrame()).toContain("[space]");
    collect();
    expect(whole()).not.toContain("token-59");
    view.stdin.write("y");
    await tick(QUIET + 60);
    expect(decisions).toEqual([]);

    for (let i = 0; i < 12 && c.getState().approval !== null && !c.getState().approval?.armed; i++) {
      view.stdin.write(" ");
      await tick(30);
      collect();
    }

    expect(whole()).toBe(command.replace(/\n/g, "\\n"));
    await tick(QUIET + 100);
    // the clock no longer redraws while the card waits
    const frames = view.frames.length;

    await tick(400);
    expect(view.frames.length).toBe(frames);
    view.stdin.write("y");
    await c.idle();
    expect(decisions).toEqual([true]);
  });
});

describe("closed input", () => {
  it("end of input while a card is up refuses and quits", async () => {
    const decisions: boolean[] = [];
    let quit = 0;
    const c = new ChatController(asking("ls", decisions).chat, { onQuit: () => quit++, quietMs: QUIET });
    const input = new PassThrough();

    c.watchInput(input);
    c.submit("go");
    await tick();
    expect(c.keys.waiting()).toBe(true);
    input.end();
    input.resume();
    await c.idle();
    expect(decisions).toEqual([false]);
    expect(quit).toBeGreaterThan(0);
  });
});

describe("a is this command, for the rest of THIS turn", () => {
  it("the same command is not asked again in the turn, and is asked again in the next turn", async () => {
    const decisions: boolean[] = [];
    const c = new ChatController(asking("npm test", decisions, true).chat, { quietMs: QUIET });

    c.submit("one");
    await tick();
    await armCard(c);
    c.pressApprovalKey("a");
    await c.idle();
    expect(decisions).toEqual([true, true]);
    expect(c.getState().approval).toBeNull();

    c.submit("two");
    await tick();
    expect(c.getState().approval?.command).toBe("npm test");
    expect(c.keys.waiting()).toBe(true);
    c.interrupt();
    await c.idle();
  });
});

describe("a key is bound to the question it was armed for", () => {
  it("a mismatch refuses the waiting question and delivers nothing", async () => {
    const keys = new KeyReader();

    keys.expect(5);

    const waiting = keys.next(null);

    expect(keys.press("y", 1)).toBe(false);
    expect(await waiting).toEqual({ kind: "line", text: "n" });
  });

  it("a match delivers the key", async () => {
    const keys = new KeyReader();

    keys.expect(5);

    const waiting = keys.next(null);

    expect(keys.press("y", 5)).toBe(true);
    expect(await waiting).toEqual({ kind: "line", text: "y" });
  });

  it("no expectation at all is a mismatch", async () => {
    const keys = new KeyReader();
    const waiting = keys.next(null);

    expect(keys.press("y", 1)).toBe(false);
    expect(await waiting).toEqual({ kind: "line", text: "n" });
  });
});
