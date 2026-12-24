// C-508: how `chat` shows a run the guards ended, and the turn limit `chat` gives each turn.
import { describe, expect, it } from "vitest";
import { parseArgs } from "../../src/args.js";
import { askBase } from "../../src/chat-base.js";
import { renderEvent } from "../../src/chat.js";

const line = (event: object): string => JSON.stringify(event);

describe("chat and a stopped run", () => {
  it("a loop or stalled run prints the app's own words, and its preamble is not shown as the answer", () => {
    expect(renderEvent(line({ event: "answer", exit: "loop", final: false, text: "Let me search again..." }))).toBeNull();
    expect(renderEvent(line({ event: "run_end", exit: "loop" }))).toBe("Stopped: the model kept repeating the same call. Send a message to steer it.");
    expect(renderEvent(line({ event: "run_end", exit: "stalled" }))).toContain("Stopped:");
    expect(renderEvent(line({ event: "run_end", exit: "complete" }))).toBeNull();
  });

  it("a final answer is shown as before, and an event with no final field counts as final", () => {
    expect(renderEvent(line({ event: "answer", final: true, text: "Paris." }))).toBe("\nParis.\n");
    expect(renderEvent(line({ event: "answer", text: "Paris." }))).toBe("\nParis.\n");
  });

  it("a turn_limit run says so in words and shows nothing as the answer; an abort or error shows what was streamed, marked", () => {
    expect(renderEvent(line({ event: "answer", exit: "turn_limit", final: false, text: "" }))).toBeNull();
    expect(renderEvent(line({ event: "answer", exit: "loop", final: false, text: "Let me search again" }))).toBeNull();
    expect(renderEvent(line({ event: "run_end", exit: "turn_limit", turns: 200 }))).toBe("Stopped after 200 turns. Send a message to continue.");
    expect(renderEvent(line({ event: "answer", exit: "aborted", final: false, text: "The answer is par" }))).toBe("\nThe answer is par (cut off)\n");
    expect(renderEvent(line({ event: "answer", exit: "aborted", final: false, text: "" }))).toBeNull();
  });

  it("chat passes no turn limit of its own: ask's default (200) applies, and --max-turns goes through", () => {
    const flags = (argv: string[]) => parseArgs(["chat", ...argv], { chat: { "max-turns": "number" } }).flags;

    expect(askBase(flags([]), "http://s", "http://m", "ask").join(" ")).not.toContain("--max-turns");
    expect(askBase(flags(["--max-turns", "80"]), "http://s", "http://m", "ask").join(" ")).toContain("--max-turns 80");
  });
});
