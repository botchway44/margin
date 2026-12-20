// C-491: what a continued chat shows of the chat so far: every string cleaned, the last 20, in the plain loop and on the interactive screen.
import { describe, expect, it } from "vitest";
import { runChat } from "../../src/chat.js";
import type { HistoryLine } from "../../src/chat-history.js";
import { toHistory } from "../../src/chats/history.js";
import { ChatController } from "../../src/tui/controller.js";
import { fakeChat, flagsOf } from "../helpers/tui-fake.js";
import { PassThrough } from "node:stream";
import type { CliDeps } from "../../src/cli.js";

const HOSTILE = "\x1b]52;c;aGVsbG8=\x07\x1b[2Jevil‮liar\r\x1b]0;title\x07";
const lines = (n: number): { role: HistoryLine["role"]; text: string }[] => Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? "you" : "assistant", text: `message ${i + 1}` }));

describe("toHistory", () => {
  it("keeps the last 20, oldest first", () => {
    const kept = toHistory(lines(30));

    expect(kept).toHaveLength(20);
    expect(kept[0]?.text).toBe("message 11");
    expect(kept[19]?.text).toBe("message 30");
  });

  it("cleans every string (escape sequences, controls, bidi marks)", () => {
    const kept = toHistory([{ role: "assistant", text: HOSTILE }, { role: "tool", text: "(tool: \x1b[31mread_file\x1b[0m)" }]);

    expect(kept.map((l) => l.text)).toEqual(["evilliar", "(tool: read_file)"]);
  });
});

describe("the plain loop", () => {
  it("prints the earlier messages once, before the first prompt, and nothing when there are none", async () => {
    const run = async (history: HistoryLine[] | undefined): Promise<string> => {
      const written: string[] = [];
      const stdin = new PassThrough();
      const deps: CliDeps = { env: { TERM: "dumb" }, err: () => undefined, out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: () => Promise.resolve() };
      const done = runChat({ deps, flags: flagsOf({ conv: "old" }), history, plain: true, runTurn: async () => 0, storeUrl: "http://127.0.0.1:1", write: (t) => void written.push(t) });

      stdin.write("/quit\n");
      await done;

      return written.join("");
    };
    const shown = await run(toHistory([...lines(2), { role: "assistant", text: HOSTILE }]));

    expect(shown).toContain("earlier in this chat");
    expect(shown.indexOf("message 1")).toBeGreaterThan(-1);
    expect(shown.indexOf("message 1")).toBeLessThan(shown.indexOf("message 2"));
    expect(shown).toContain("evilliar");
    expect(shown).not.toMatch(/\x1b\]|\x07|‮/);
    expect(await run(undefined)).not.toContain("earlier in this chat");
  });
});

describe("the interactive screen", () => {
  it("starts with the earlier messages as items (you / assistant), above anything new", () => {
    const { chat } = fakeChat(async () => 0);
    const controller = new ChatController({ ...chat, history: toHistory([{ role: "you", text: "hello" }, { role: "assistant", text: "hi there" }, { role: "tool", text: "(tool: read_file)" }]) });
    const items = controller.getState().items;

    expect(items.map((i) => i.kind)).toEqual(["notice", "you", "answer", "notice"]);
    expect(items.flatMap((i) => (i.kind === "you" || i.kind === "answer" || i.kind === "notice" ? [i.text] : []))).toEqual(["earlier in this chat (last 3 messages)", "hello", "hi there", "(tool: read_file)"]);
  });

  it("with no history the screen starts empty, as before", () => {
    const { chat } = fakeChat(async () => 0);

    expect(new ChatController(chat).getState().items).toEqual([]);
  });
});
