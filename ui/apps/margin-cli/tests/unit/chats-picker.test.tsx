// The picker screen, drawn with ink-testing-library over a fake store: frames at 40/60/80/140 columns with CJK and emoji names, the preview right / below /
// hidden, the filter, help, the read-only transcript, the key map, the states, and that nothing from the store can put an escape sequence in a frame.
import stringWidth from "string-width";
import { render, cleanup } from "ink-testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { ChatsApp } from "../../src/chats/picker.js";
import { PickerController } from "../../src/chats/controller.js";
import { ChatsReader } from "../../src/chats/reader.js";
import { fakeChatsFetch, manyChats, msg, type FakeOptions } from "../helpers/chats-fake.js";

afterEach(cleanup);

const URL_OK = "http://127.0.0.1:41999";
const tick = (ms = 25): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const stripCsi = (text: string): string => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const KEY = { down: "\x1b[B", pgdn: "\x1b[6~", pgup: "\x1b[5~", up: "\x1b[A" };

function mount(options: FakeOptions, columns: number, rows = 24, previewOn = columns >= 60) {
  const fake = fakeChatsFetch(options);
  const controller = new PickerController(new ChatsReader(URL_OK, fake.fetch), { previewOn, url: URL_OK });
  const view = render(<ChatsApp controller={controller} />);

  Object.defineProperty(view.stdout, "rows", { configurable: true, value: rows });
  Object.defineProperty(view.stdout, "columns", { configurable: true, value: columns });
  view.stdout.emit("resize");
  const frame = (): string => stripCsi(view.lastFrame() ?? "");

  controller.start();

  return { calls: fake.calls, controller, frame, view };
}

const NAMES: FakeOptions["chats"] = [
  { id: "a", lastModified: Date.now() - 120_000, name: "日本語のとても長いチャットの名前を持つ会話" },
  { id: "b", lastModified: Date.now() - 7_200_000, name: "🙂🎉 party planning with emoji 🎉🙂 and a very long tail" },
  { id: "c", lastModified: Date.now() - 3 * 86_400_000, name: "plain chat" },
];
const MESSAGES = { a: [msg("user", "こんにちは"), msg("assistant", "hello there")], b: [msg("user", "plan the party")], c: [msg("user", "first"), msg("assistant", "second line one\nsecond line two")] };

describe("the list at four widths", () => {
  it.each([40, 60, 80, 140])("at %i columns no line is wider than the terminal and the chats are shown", async (columns) => {
    const t = mount({ chats: NAMES, messages: MESSAGES }, columns);

    await tick(60);

    const lines = t.frame().split("\n");

    expect(Math.max(...lines.map((l) => stringWidth(l)))).toBeLessThanOrEqual(columns);
    expect(t.frame()).toContain("plain chat");
    expect(t.frame()).toContain("▸");
    expect(t.frame()).toContain("3 chats");
  });
});

describe("the preview", () => {
  it("is on the right at 140 columns: the selected chat's messages share a line with its row", async () => {
    const t = mount({ chats: NAMES, messages: MESSAGES }, 140);

    await tick(300);
    expect(t.frame().split("\n").some((l) => l.includes("│") && l.includes("こんにちは"))).toBe(true);
    expect(t.frame()).toContain("latest");
  });

  it("is below the table at 80 columns", async () => {
    const t = mount({ chats: NAMES, messages: MESSAGES }, 80);

    await tick(300);

    const lines = t.frame().split("\n");
    const at = lines.findIndex((l) => l.includes("こんにちは"));

    expect(at).toBeGreaterThan(lines.findIndex((l) => l.includes("plain chat")));
    expect(lines[at]).not.toContain("│");
  });

  it("is hidden under 60 columns, and p shows it full-screen", async () => {
    const t = mount({ chats: NAMES, messages: MESSAGES }, 50);

    await tick(300);
    expect(t.frame()).not.toContain("こんにちは");
    t.view.stdin.write("p");
    await tick(300);
    expect(t.frame()).toContain("こんにちは");
    expect(t.frame()).not.toContain("plain chat");
    t.view.stdin.write("p");
    await tick();
    expect(t.frame()).toContain("plain chat");
  });
});

describe("keys", () => {
  it("j/k and the arrows move the mark, g and G jump, q quits", async () => {
    const t = mount({ chats: manyChats(60), messages: {} }, 80);

    await tick(60);

    const marked = (): string => t.frame().split("\n").find((l) => l.includes("▸")) ?? "";

    expect(marked()).toContain("chat 1");
    t.view.stdin.write("j");
    await tick();
    expect(marked()).toContain("chat 2");
    t.view.stdin.write(KEY.down);
    await tick();
    expect(marked()).toContain("chat 3");
    t.view.stdin.write("k");
    await tick();
    expect(marked()).toContain("chat 2");
    t.view.stdin.write("G");
    await tick(60);
    expect(marked()).toContain("chat 60");
    t.view.stdin.write("g");
    await tick(60);
    expect(marked()).toContain("chat 1 ");
    t.view.stdin.write(KEY.pgdn);
    await tick();
    expect(marked()).not.toContain("chat 1 ");
    t.view.stdin.write("q");
    await tick();
    expect(t.controller.getState().quit).toBe(true);
  });

  it("keys that arrive together (a held key) are each a key", async () => {
    const t = mount({ chats: manyChats(60), messages: {} }, 80);

    await tick(60);
    t.view.stdin.write("jjjj");
    await tick();
    expect(t.frame().split("\n").find((l) => l.includes("▸"))).toContain("chat 5");
  });

  it("draws only the rows that fit around the cursor", async () => {
    const t = mount({ chats: manyChats(500), messages: {} }, 80, 20, false);

    await tick(60);
    expect(t.frame().split("\n").length).toBeLessThanOrEqual(20);
    expect(t.frame()).not.toContain("chat 40 ");
  });

  it("/ opens the filter, typing shows in the header, Esc clears it and Enter keeps it", async () => {
    const t = mount({ chats: manyChats(30), messages: {} }, 80, 24, false);

    await tick(60);
    t.view.stdin.write("/");
    await tick();
    t.view.stdin.write("chat 2");
    await tick();
    expect(t.frame()).toContain("/ chat 2");
    await tick(350);
    expect(t.frame()).toContain("chat 20");
    expect(t.frame()).not.toContain("chat 3 ");
    t.view.stdin.write("\r");
    await tick();
    expect(t.controller.getState().filtering).toBe(false);
    expect(t.frame()).toContain("chat 2");
    t.view.stdin.write("\x1b");
    await tick(350);
    expect(t.controller.getState().filter).toBe("");
    expect(t.frame()).toContain("chat 3 ");
  });

  it("h opens the help, which lists the keys and offers no continue key; any close key returns", async () => {
    const t = mount({ chats: manyChats(3), messages: {} }, 80);

    await tick(60);
    t.view.stdin.write("h");
    await tick();
    expect(t.frame()).toContain("Enter");
    expect(t.frame()).toContain("filter");
    expect(t.frame().toLowerCase()).not.toContain("continue");
    t.view.stdin.write("h");
    await tick();
    expect(t.frame()).toContain("chat 1");
    expect(t.frame()).not.toContain("keys");
  });

  it("the footer never offers a continue key", async () => {
    const t = mount({ chats: manyChats(3), messages: {} }, 140);

    await tick(60);
    expect(t.frame().toLowerCase()).not.toContain("continue");
  });
});

describe("the transcript", () => {
  it("Enter opens the chat read-only, with the roles, wrapped text; Esc goes back to the list", async () => {
    const t = mount({ chats: NAMES, messages: MESSAGES }, 60);

    await tick(60);
    t.view.stdin.write("j");
    await tick();
    t.view.stdin.write("j");
    await tick();
    t.view.stdin.write("\r");
    await tick(200);
    expect(t.frame()).toContain("plain chat");
    expect(t.frame()).toContain("first");
    expect(t.frame()).toContain("second line one");
    expect(t.frame()).toContain("second line two");
    expect(t.frame()).toContain("you");
    expect(t.frame()).not.toContain("▸");
    t.view.stdin.write("\x1b");
    await tick(100);
    expect(t.controller.getState().transcript).toBeNull();
    expect(t.frame()).toContain("▸");
  });

  it("scrolls back through a long chat and loads older pages at the top", async () => {
    const all = Array.from({ length: 120 }, (_, i) => msg(i % 2 === 0 ? "user" : "assistant", `line number ${i}`, { id: `x${i}` }));
    const t = mount({ chats: manyChats(1), messages: { c1: all } }, 80, 12, false);

    await tick(60);
    t.view.stdin.write("\r");
    await tick(200);
    expect(t.frame()).toContain("line number 119");
    for (let i = 0; i < 12; i++) t.view.stdin.write(KEY.pgup);
    await tick(300);
    expect(t.controller.getState().transcript?.lines.length).toBeGreaterThan(50);
    t.view.stdin.write("G");
    await tick(100);
    expect(t.frame()).toContain("line number 119");
  });
});

describe("states", () => {
  it("loading, empty, no match and an unreachable store each say what is going on", async () => {
    const loading = mount({ chats: manyChats(2) }, 80);

    expect(loading.frame()).toContain("loading chats");
    cleanup();

    const empty = mount({ chats: [] }, 80);

    await tick(60);
    expect(empty.frame()).toContain("no chats in this store");
    cleanup();

    const none = mount({ chats: manyChats(3) }, 80);

    await tick(60);
    none.view.stdin.write("/");
    await tick();
    none.view.stdin.write("zzz");
    await tick(350);
    expect(none.frame()).toContain('no chat matches "zzz"');
    cleanup();

    const down = mount({ chats: manyChats(3), listStatus: 500 }, 80);

    await tick(60);
    expect(down.frame()).toContain("store said no");
    expect(down.frame()).toContain("q to quit");
    down.view.stdin.write("q");
    await tick();
    expect(down.controller.getState().quit).toBe(true);
  });
});

describe("nothing from the store reaches the screen as an escape sequence", () => {
  const HOSTILE = "\x1b]52;c;aGVsbG8=\x07\x1b[2Jevil\u202eliar\r\x1b]0;title\x07";

  it("names, workspace names, message text and tool names are inert in the list, the preview and the transcript", async () => {
    const t = mount(
      { chats: [{ id: "h", lastModified: Date.now(), name: HOSTILE, workspaceId: "w" }], messages: { h: [msg("user", HOSTILE), msg("assistant", "", { toolCalls: JSON.stringify([{ function: { name: HOSTILE } }]) })] }, workspaces: [{ id: "w", name: HOSTILE }] },
      140,
    );

    await tick(300);

    const raw = (): string => t.view.lastFrame() ?? "";

    expect(raw()).toContain("evil");
    expect(raw()).not.toContain("\x1b]");
    expect(raw()).not.toContain("\x07");
    expect(raw()).not.toContain("\u202e");

    // Ink also drops escape sequences it is handed, so the frame alone could hide a missing clean: the strings the views receive are checked too
    const inert = /^[^\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]*$/;
    const state = t.controller.getState();

    expect(state.rows.every((r) => inert.test(r.name) && inert.test(r.workspace))).toBe(true);
    expect(state.preview.kind === "ready" && state.preview.lines.every((l) => inert.test(l.text) && inert.test(l.flat))).toBe(true);
    t.view.stdin.write("\r");
    await tick(200);
    expect(raw()).toContain("evil");
    expect(raw()).not.toContain("\x1b]");
    expect(raw()).not.toContain("\x07");
    expect(raw()).not.toContain("\u202e");
    expect(t.controller.getState().transcript?.lines.every((l) => inert.test(l.text))).toBe(true);
  });
});

describe("the whole screen is a read", () => {
  it("driving every key sends only GETs to the allowed routes and never asks for a token", async () => {
    const t = mount({ chats: manyChats(150), messages: { c1: [msg("user", "a")], c2: [msg("user", "b")] }, prefs: [], workspaces: [] }, 140);

    await tick(300);
    for (const key of ["j", "j", "G", "g", "p", "p", "/", "c", "\r", "\x1b", "h", "h", "\r", "j", KEY.pgdn, "\x1b", "q"]) {
      t.view.stdin.write(key);
      await tick(40);
    }

    await tick(300);
    expect(t.calls.length).toBeGreaterThan(4);
    expect(t.calls.every((c) => c.method === "GET")).toBe(true);
    expect(t.calls.every((c) => /^\/api\/(conversations|workspaces|prefs)(\/|\?|$)/.test(c.path))).toBe(true);
    expect(t.calls.some((c) => c.path.includes("ui-token") || c.headers["x-margin-ui"] !== undefined)).toBe(false);
  });
});

describe("a paste is not a row of hot keys", () => {
  it("outside the filter it does nothing at all", async () => {
    const t = mount({ chats: manyChats(30), messages: {} }, 80);

    await tick(60);
    t.view.stdin.write("quit? /abc\nq");
    await tick(100);

    const state = t.controller.getState();

    expect([state.quit, state.filtering, state.filter, state.cursor, state.help]).toEqual([false, false, "", 0, false]);
  });

  it("a held movement key that arrives as one chunk is key repeat, however long", async () => {
    const t = mount({ chats: manyChats(60), messages: {} }, 80);

    await tick(60);
    t.view.stdin.write("jjjjjj");
    await tick(100);
    expect(t.controller.getState().cursor).toBe(6);
  });

  it("any other multi-character chunk is a paste: q?p and /gq do nothing", async () => {
    const t = mount({ chats: manyChats(30), messages: {} }, 80);

    await tick(60);
    for (const chunk of ["q?p", "/gq", "jk", "jjjjq"]) {
      t.view.stdin.write(chunk);
      await tick(60);
    }

    const state = t.controller.getState();

    expect([state.quit, state.filtering, state.filter, state.cursor, state.help]).toEqual([false, false, "", 0, false]);
  });

  it("a bracketed paste of q does nothing outside the filter and types q inside it; a lone q still quits", async () => {
    const t = mount({ chats: manyChats(30), messages: {} }, 80);

    await tick(60);
    t.view.stdin.write("\x1b[200~q\x1b[201~");
    await tick(100);
    expect(t.controller.getState().quit).toBe(false);
    t.view.stdin.write("/");
    await tick();
    t.view.stdin.write("\x1b[200~q\x1b[201~");
    await tick(100);
    expect(t.controller.getState().quit).toBe(false);
    expect(t.controller.getState().filter).toBe("q");
    t.view.stdin.write("\x1b");
    await tick(350);
    t.view.stdin.write("q");
    await tick();
    expect(t.controller.getState().quit).toBe(true);
  });

  it("inside the filter it only types, newlines dropped and escape sequences cleaned", async () => {
    const t = mount({ chats: manyChats(30), messages: {} }, 80);

    await tick(60);
    t.view.stdin.write("/");
    await tick();
    t.view.stdin.write("quit? /abc\nq\x1b]0;x\x07z");
    await tick(100);

    const state = t.controller.getState();

    expect(state.quit).toBe(false);
    expect(state.filter).not.toMatch(/[\x00-\x1f]/);
    expect(state.filter).toContain("quit? /abc");
    expect(t.frame()).not.toContain("\x1b]");
  });
});

describe("a frame is never taller than the window", () => {
  it.each([5, 6, 8, 12, 24])("the list, the help and a transcript at %i rows", async (rows) => {
    const t = mount({ chats: manyChats(40), messages: { c1: Array.from({ length: 30 }, (_, i) => msg("user", `message ${i}`, { id: `x${i}` })) } }, 60, rows, true);

    await tick(150);

    const tall = (): number => (t.view.lastFrame() ?? "").split("\n").length;

    expect(tall()).toBeLessThanOrEqual(rows - 1);
    t.view.stdin.write("h");
    await tick();
    expect(tall()).toBeLessThanOrEqual(rows - 1);
    t.view.stdin.write("h");
    await tick();
    t.view.stdin.write("\r");
    await tick(150);
    expect(tall()).toBeLessThanOrEqual(rows - 1);
  });

  it.each([2, 3, 4])("at %i rows it says the terminal is too small, and q still quits", async (rows) => {
    const t = mount({ chats: manyChats(5), messages: {} }, 60, rows);

    await tick(100);
    expect(t.frame()).toContain("too small");
    expect((t.view.lastFrame() ?? "").split("\n").length).toBeLessThanOrEqual(Math.max(1, rows - 1));
    t.view.stdin.write("q");
    await tick();
    expect(t.controller.getState().quit).toBe(true);
  });
});

describe("a failed next page shows in the footer", () => {
  it("says so and keeps the list", async () => {
    const t = mount({ chats: manyChats(250), failMoreWith: 500, messages: {} }, 80, 40, false);

    await tick(100);
    t.view.stdin.write("G");
    await tick(100);
    expect(t.frame()).toContain("more broke");
    expect(t.frame()).toContain("chat 1");
  });
});
