import { describe, expect, it } from "vitest";
import { parseEventLine } from "../../src/event-view.js";
import { cleanView, safeCommand } from "../../src/tui/clean-view.js";
import { applyView, endTurn, initialState, type ChatState } from "../../src/tui/state.js";

const line = (event: object): string => JSON.stringify(event);

function play(events: Array<[object, number]>): ChatState {
  let state = initialState();

  for (const [event, at] of events) {
    const view = parseEventLine(line(event));

    if (view !== null) state = applyView(state, cleanView(view), at);
  }

  return state;
}

const call = (id: string, name: string, args: object = {}): object => ({ arguments: JSON.stringify(args), event: "tool_call", id, name });
const result = (id: string, extra: object = {}): object => ({ chars: 5, event: "tool_result", id, isError: false, name: "x", refused: false, ...extra });

describe("event -> screen state", () => {
  it("a tool call is a running card, a result closes it with its duration", () => {
    const state = play([
      [call("1", "read_file", { path: "src/foo.ts" }), 1000],
      [result("1"), 1100],
    ]);

    expect(state.items).toEqual([{ detail: "src/foo.ts", durationMs: 100, exit: null, id: "1", kind: "tool", name: "read_file", refusal: null, shell: false, startedAt: 1000, status: "ok" }]);
  });

  it("a failed result is failed, an unknown tool is refused, a shell refusal is refused, a non-zero exit is failed", () => {
    const state = play([
      [call("1", "a"), 0],
      [result("1", { isError: true }), 5],
      [call("2", "b"), 0],
      [result("2", { isError: true, refused: true }), 5],
      [call("3", "exec_shell_command", { command: "rm x" }), 0],
      [{ event: "shell", exitCode: null, id: "3", refusal: "declined" }, 1],
      [result("3"), 5],
      [call("4", "exec_shell_command", { command: "false" }), 0],
      [{ event: "shell", exitCode: 1, id: "4", refusal: null }, 1],
      [result("4"), 5],
      [call("5", "exec_shell_command", { command: "true" }), 0],
      [{ event: "shell", exitCode: 0, id: "5", refusal: null }, 1],
      [result("5"), 5],
    ]);

    expect(state.items.map((item) => (item.kind === "tool" ? item.status : item.kind))).toEqual(["failed", "refused", "refused", "failed", "ok"]);
  });

  it("the answer is an item, remembered for /copy, and feeds the facts the header shows", () => {
    const state = play([
      [{ event: "run_start", window: { source: "props", tokens: 131072 }, warnings: ["shell approvals: ALL"] }, 0],
      [{ event: "answer", ms: 4200, predictedN: 200, promptN: 4000, text: "  hello  " }, 1],
    ]);

    expect(state.lastAnswer).toBe("hello");
    expect(state.facts).toEqual({ lastStepTokens: 4200, lastTurnMs: 4200, windowTokens: 131072 });
    expect(state.items.map((i) => i.kind)).toEqual(["notice", "answer"]);
  });

  it("an approval request shows a card (not yet armed); the answer event clears it", () => {
    const asked = play([[{ command: "npm test", event: "approval_request", flagged: null, folder: "/w", grants: [], id: 3, timeoutSec: 60, tool: "exec_shell_command" }, 0]]);

    expect(asked.approval).toEqual({ armed: false, blocked: false, confirm: false, page: 0, pages: 1, seen: [], command: "npm test", flagged: null, folder: "/w", id: 3, timeoutSec: 60 });
    expect(applyView(asked, cleanView({ by: "person", decision: "once", id: 3, kind: "approval_answer" }), 1).approval).toBeNull();
  });

  it("endTurn closes a card that was still running, so no spinner is left", () => {
    const state = endTurn(play([[call("1", "read_file", { path: "p" }), 10]]), 50);

    expect(state.running).toBe(false);
    expect(state.items[0]).toMatchObject({ durationMs: 40, status: "failed" });
  });

  it("events the screen has no use for change nothing", () => {
    expect(play([[{ event: "request", sha256: "x" }, 0], [{ event: "compaction" }, 0]])).toEqual(initialState());
  });
});

describe("hostile event text reaches the state only cleaned", () => {
  const evil = "x\x1b]52;c;ZXZpbA==\x07\x1b[2J\rEVIL‮";
  const clean = "xEVIL";

  it("answer, tool name and argument, warnings, errors and notices carry no escape", () => {
    const state = play([
      [{ event: "run_start", warnings: [evil] }, 0],
      [call("1", evil, { path: evil }), 0],
      [{ event: "error", message: evil }, 0],
      [{ event: "answer", text: evil }, 0],
      [{ event: "approval_request", command: `${evil}\nrm -rf /`, flagged: evil, folder: evil, id: 1, timeoutSec: 1 }, 0],
    ]);
    const strings: string[] = [];

    JSON.parse(JSON.stringify(state), (_key, value) => (typeof value === "string" ? strings.push(value) : value));
    expect(strings.length).toBeGreaterThan(10);

    for (const text of strings) expect(text).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\u200b-\u200f\ufeff]/);

    expect(state.items[1]).toMatchObject({ detail: clean, name: clean });
    expect(state.lastAnswer).toBe(clean);
  });

  it("a shell command is shown in full with newlines and control characters made visible", () => {
    expect(safeCommand("echo a\nrm -rf /\x1b[2J\x00b")).toBe("echo a\nrm -rf /\\x1b[2J\\x00b");
    expect(safeCommand("x".repeat(500))).toHaveLength(500);
  });
});

describe("hidden characters in a command are shown, not dropped", () => {
  it("every space that is not a plain space, the fillers and the tag block are written out", () => {
    expect(safeCommand("a\u00a0b\u3000c\u2003d")).toBe("a\\xa0b\\u3000c\\u2003d");
    expect(safeCommand("rm\u3164-rf")).toBe("rm\\u3164-rf");
    expect(safeCommand("a\u{E0041}b")).toBe("a\\u{e0041}b");
    expect(safeCommand("a\u00adb")).toBe("a\\xadb");
    expect(safeCommand("plain space stays")).toBe("plain space stays");
  });
});

describe("a run the guards stopped (C-508)", () => {
  it("run_end loop adds the stop notice, and the non-final preamble is not drawn as an answer", () => {
    const state = play([
      [{ event: "answer", exit: "loop", final: false, text: "Let me search again...", ms: 1, promptN: 1, predictedN: 1 }, 1000],
      [{ event: "run_end", exit: "loop", turns: 5 }, 1001],
    ]);

    expect(state.items).toEqual([{ kind: "notice", level: "warn", text: "Stopped: the model kept repeating the same call. Send a message to steer it." }]);
    expect(state.lastAnswer).toBeNull();
  });

  it("turn_limit says how many turns, and a plain complete run_end adds nothing", () => {
    expect(play([[{ event: "run_end", exit: "turn_limit", turns: 200 }, 1]]).items).toEqual([{ kind: "notice", level: "warn", text: "Stopped after 200 turns. Send a message to continue." }]);
    expect(play([[{ event: "run_end", exit: "complete", turns: 2 }, 1]]).items).toEqual([]);
  });

  it("the partial text of an abort is drawn, marked; a final answer is drawn as before", () => {
    const cut = play([[{ event: "answer", exit: "aborted", final: false, text: "half an ans" }, 1]]);
    const whole = play([[{ event: "answer", exit: "complete", final: true, text: "Paris." }, 1]]);

    expect(cut.items).toEqual([{ kind: "answer", text: "half an ans (cut off)" }]);
    expect(whole.items).toEqual([{ kind: "answer", text: "Paris." }]);
  });
});
