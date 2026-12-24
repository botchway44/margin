// C-508: how `chat` shows a run the guards ended, and the turn limit `chat` gives each turn.
import { describe, expect, it } from "vitest";
import { parseArgs } from "../../src/args.js";
import { askBase, CHAT_DEFAULT_MAX_TURNS } from "../../src/chat-base.js";
import { renderEvent } from "../../src/chat.js";

const line = (event: object): string => JSON.stringify(event);

describe("chat and a stopped run", () => {
  it("a loop or stalled run prints the app's own words, and its preamble is not shown as the answer", () => {
    expect(renderEvent(line({ event: "answer", final: false, text: "Let me search again..." }))).toBeNull();
    expect(renderEvent(line({ event: "run_end", exit: "loop" }))).toBe("Stopped: the model kept repeating the same call. Send a message to steer it.");
    expect(renderEvent(line({ event: "run_end", exit: "stalled" }))).toContain("Stopped:");
    expect(renderEvent(line({ event: "run_end", exit: "complete" }))).toBeNull();
  });

  it("a final answer is shown as before, and an event with no final field counts as final", () => {
    expect(renderEvent(line({ event: "answer", final: true, text: "Paris." }))).toBe("\nParis.\n");
    expect(renderEvent(line({ event: "answer", text: "Paris." }))).toBe("\nParis.\n");
  });

  it("chat gives each turn 30 turns unless --max-turns is given", () => {
    const flags = (argv: string[]) => parseArgs(["chat", ...argv], { chat: { "max-turns": "number" } }).flags;

    expect(CHAT_DEFAULT_MAX_TURNS).toBe(30);
    expect(askBase(flags([]), "http://s", "http://m", "ask").join(" ")).toContain("--max-turns 30");
    expect(askBase(flags(["--max-turns", "80"]), "http://s", "http://m", "ask").join(" ")).toContain("--max-turns 80");
  });
});
