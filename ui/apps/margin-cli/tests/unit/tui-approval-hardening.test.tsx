import { PassThrough } from "node:stream";
import { cleanup, render } from "ink-testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { KeyReader } from "../../src/tui/key-reader.js";
import { App, approvalKeyOf } from "../../src/tui/app.js";
import { ChatController } from "../../src/tui/controller.js";
import stringWidth from "string-width";
import { cardRows, fitCard, wrapText } from "../../src/tui/paging.js";
import { FAST, QUIET, SEEN, armCard, fakeChat, tick, type TurnApi } from "../helpers/tui-fake.js";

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
    const c = new ChatController(asking("ls", decisions).chat, { quietMs: 100, seenMs: 10 });

    c.submit("go");
    await tick();

    const id = c.getState().approval?.id ?? -1;

    expect(c.pressApprovalKey("y")).toBe(false);
    c.layoutApproval(id, 1, true, "t");
    c.pageDrawn(id, 0);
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
  it("wraps by the width Ink measures (wide characters count 2, marks 0) and drops nothing", () => {
    for (const text of ["x".repeat(200), "✅".repeat(100), "日本語".repeat(40), "e\u0301".repeat(90), "☀️⌚🌀🇬🇭".repeat(30)]) {
      const lines = wrapText(text, 40);

      expect(lines.every((l) => stringWidth(l) <= 40)).toBe(true);
      expect(lines.join("")).toBe(text);
    }
  });

  it("numbers each real line, keeps every row within the width, and puts the folder and flagged note in the same pages", () => {
    const rows = cardRows(["echo hi", "rm -rf ~"], "/w", "x".repeat(300), 30);

    expect(rows[0]).toEqual({ text: "1 | echo hi", tone: "command" });
    expect(rows[1]).toEqual({ text: "2 | rm -rf ~", tone: "command" });
    expect(rows.every((r) => stringWidth(r.text) <= 30)).toBe(true);
    expect(rows.filter((r) => r.tone === "flagged").map((r) => r.text).join("")).toBe(`flagged: ${"x".repeat(300)}`);
  });

  it("fits whole when it can, pages when it cannot, and says when even a page does not fit", () => {
    expect(fitCard(5, 20)).toEqual({ fits: true, pageRows: 5, pages: 1 });
    expect(fitCard(50, 20)).toEqual({ fits: true, pageRows: 15, pages: 4 });
    expect(fitCard(50, 7).fits).toBe(false);
  });

  it("keys do not count until the last page was viewed, then the quiet period", async () => {
    const decisions: boolean[] = [];
    const c = new ChatController(asking("x".repeat(500), decisions).chat, FAST);

    c.submit("go");
    await tick();

    const id = c.getState().approval?.id ?? -1;

    c.layoutApproval(id, 3, true, "t");
    c.pageDrawn(id, 0);
    await tick(QUIET + 80);
    expect(c.getState().approval?.armed).toBe(false);
    expect(c.pressApprovalKey("y")).toBe(false);
    c.noteKey();
    c.turnPage(1);
    c.pageDrawn(id, 1);
    await tick(QUIET + 80);
    expect(c.pressApprovalKey("y")).toBe(false);
    c.noteKey();
    c.turnPage(1);
    c.pageDrawn(id, 2);
    await tick(SEEN + 5);
    expect(c.getState().approval).toMatchObject({ page: 2, seen: [0, 1, 2] });
    expect(c.pressApprovalKey("y")).toBe(false);
    await tick(QUIET + 80);
    expect(c.pressApprovalKey("y")).toBe(true);
    await c.idle();
    expect(decisions).toEqual([true]);
  });

  it("on screen: an overflowing command shows 'hidden' and a page key, y is ignored until every page was seen, and the clock stops", async () => {
    const command = Array.from({ length: 60 }, (_, i) => `token-${String(i).padStart(2, "0")}`).join("\n");
    const decisions: boolean[] = [];
    const fake = asking(command, decisions);
    const c = new ChatController(fake.chat, FAST);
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

      pages.set(from, rowsOfFrame.slice(title + 1, header).map((r) => r.replace(/^[│\s]+|[│\s]+$/g, "")).join(" "));
    };
    const whole = (): string => [...pages.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]).join(" ");

    expect(view.lastFrame()).toMatch(/hidden/);
    expect(view.lastFrame()).toContain("[space]");
    collect();
    expect(whole()).not.toContain("token-59");
    view.stdin.write("y");
    await tick(QUIET + 60);
    expect(decisions).toEqual([]);

    for (let i = 0; i < 20 && c.getState().approval !== null && !c.getState().approval?.armed; i++) {
      view.stdin.write(" ");
      await tick(SEEN + 50);
      collect();
    }

    for (let i = 0; i < 60; i++) expect(whole()).toContain(`token-${String(i).padStart(2, "0")}`);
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
    const c = new ChatController(asking("npm test", decisions, true).chat, FAST);

    c.submit("one");
    await tick();
    await armCard(c);
    expect(c.pressApprovalKey("a")).toBe(false);
    expect(c.getState().approval?.confirm).toBe(true);
    expect(c.pressApprovalKey("a")).toBe(true);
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

describe("one question's timers never arm the next one", () => {
  it("a second request in the same turn starts unarmed, and its own wait", async () => {
    const decisions: boolean[] = [];
    const { chat } = fakeChat(async (api) => {
      api.emit(shellCall);
      decisions.push(await api.gate.review("one", "/work", 60, api.signal));
      decisions.push(await api.gate.review("two", "/work", 60, api.signal));

      return 0;
    });
    const c = new ChatController(chat, { quietMs: 100, seenMs: 10 });

    c.submit("go");
    await tick();
    c.layoutApproval(c.getState().approval?.id ?? -1, 1, true, "t");
    c.pageDrawn(c.getState().approval?.id ?? -1, 0);
    await tick(180);
    expect(c.pressApprovalKey("y")).toBe(true);
    await tick(20);
    expect(c.getState().approval?.command).toBe("two");
    expect(c.getState().approval?.armed).toBe(false);
    expect(c.pressApprovalKey("y")).toBe(false);
    c.layoutApproval(c.getState().approval?.id ?? -1, 1, true, "t");
    c.pageDrawn(c.getState().approval?.id ?? -1, 0);
    await tick(40);
    expect(c.getState().approval?.armed).toBe(false);
    await tick(120);
    expect(c.getState().approval?.armed).toBe(true);
    c.interrupt();
    await c.idle();
  });
});

describe("what counts as a key and as a seen page", () => {
  it("a held key (repeats) keeps the keys unarmed until a full quiet period after the last repeat", async () => {
    const decisions: boolean[] = [];
    const c = new ChatController(asking("ls", decisions).chat, { quietMs: 100, seenMs: 10 });

    c.noteKey();
    c.submit("go");
    await tick();

    const id = c.getState().approval?.id ?? -1;

    c.layoutApproval(id, 1, true, "t");
    c.pageDrawn(id, 0);

    for (let i = 0; i < 8; i++) {
      await tick(40);
      c.noteKey();
    }

    expect(c.getState().approval?.armed).toBe(false);
    await tick(150);
    expect(c.getState().approval?.armed).toBe(true);
    c.interrupt();
    await c.idle();
  });

  it("a page counts as seen only after it stayed drawn: mashing the page key does not skip a page", async () => {
    const decisions: boolean[] = [];
    const c = new ChatController(asking("x", decisions).chat, { quietMs: 20, seenMs: 60 });

    c.submit("go");
    await tick();

    const id = c.getState().approval?.id ?? -1;

    c.layoutApproval(id, 3, true, "t");
    c.pageDrawn(id, 0);
    await tick(90);
    expect(c.getState().approval?.seen).toEqual([0]);
    // mash: pages 1 and 2 are turned past within a few ms; only the last one is drawn and stays
    c.turnPage(1);
    c.turnPage(1);
    c.pageDrawn(id, 2);
    await tick(90);
    expect(c.getState().approval?.seen).toEqual([0, 2]);
    expect(c.getState().approval?.armed).toBe(false);
    c.turnPage(-1);
    c.pageDrawn(id, 1);
    await tick(90);
    expect(c.getState().approval?.seen).toEqual([0, 1, 2]);
    await tick(60);
    expect(c.getState().approval?.armed).toBe(true);
    c.interrupt();
    await c.idle();
  });

  it("n and Esc refuse before the keys are armed; the measured overflow blocks y and a", async () => {
    const decisions: boolean[] = [];
    const c = new ChatController(asking("x", decisions).chat, FAST);

    c.submit("go");
    await tick();
    c.layoutApproval(c.getState().approval?.id ?? -1, 2, true, "t");
    expect(c.pressApprovalKey("y")).toBe(false);
    expect(c.pressApprovalKey("esc")).toBe(true);
    await c.idle();
    expect(decisions).toEqual([false]);
  });
});

describe("page keys that do not change the page cannot lock the card", () => {
  async function card(pages: number) {
    const c = new ChatController(asking("x", []).chat, { quietMs: 20, seenMs: 40 });

    c.submit("go");
    await tick();

    const id = c.getState().approval?.id ?? -1;

    c.layoutApproval(id, pages, true, "t");
    c.pageDrawn(id, 0);

    return { c, id };
  }

  it("a one-page card: space before the page was seen", async () => {
    const { c } = await card(1);

    await tick(10);
    c.noteKey();
    c.turnPage(1);
    await tick(120);
    expect(c.getState().approval).toMatchObject({ armed: true, seen: [0] });
    c.interrupt();
    await c.idle();
  });

  it("the last page and space; the first page and left", async () => {
    const { c, id } = await card(2);

    await tick(10);
    c.turnPage(-1);
    await tick(60);
    expect(c.getState().approval?.seen).toEqual([0]);
    c.turnPage(1);
    c.pageDrawn(id, 1);
    await tick(10);
    c.turnPage(1);
    await tick(80);
    expect(c.getState().approval).toMatchObject({ armed: true, seen: [0, 1] });
    c.interrupt();
    await c.idle();
  });
});

describe("a needs two presses, lowercase only", () => {
  async function armed(confirmMs = 3000) {
    const c = new ChatController(asking("x", []).chat, { confirmMs, quietMs: 10, seenMs: 10 });

    c.submit("go");
    await tick();
    await armCard(c);

    return c;
  }

  it("one a, and a single capital A, never approve", async () => {
    const c = await armed();

    expect(c.pressApprovalKey("a")).toBe(false);
    expect(approvalKeyOf("A", {})).toBeNull();
    expect(c.getState().approval?.armed).toBe(true);
    c.interrupt();
    await c.idle();
  });

  it("a, another key, a does not confirm; a, a does", async () => {
    const c = await armed();

    expect(c.pressApprovalKey("a")).toBe(false);
    c.cancelConfirm();
    expect(c.pressApprovalKey("a")).toBe(false);
    expect(c.pressApprovalKey("a")).toBe(true);
    await c.idle();
  });

  it("a, a pause of more than the window, a does not confirm", async () => {
    const c = await armed(80);

    expect(c.pressApprovalKey("a")).toBe(false);
    await tick(140);
    expect(c.pressApprovalKey("a")).toBe(false);
    expect(c.pressApprovalKey("a")).toBe(true);
    await c.idle();
  });
});
