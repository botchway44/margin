// C-468 slice D: a history bigger than the summary window is summarized in chunks, then the chunk summaries are merged.
import { beforeEach, describe, expect, it } from "vitest";
import { COMPACTION } from "../src/constants/compaction.js";
import { CHUNK_SUMMARY_LABEL, MAX_SUMMARY_ROUNDS, reduceForSummary, splitForSummary } from "../src/chunked-summary.js";
import { estimateRequestTokens, fitForSummary, resetTrimMemory } from "../src/context-fit.js";
import { MessageRole } from "../src/enums.js";
import { resetTokenScale } from "../src/token-scale.js";
import type { ApiChatMessageData } from "../src/types.js";

const LIMIT = 3000;
const PROMPT = COMPACTION.DEFAULT_PROMPT;

function chat(count: number, chars: number): ApiChatMessageData[] {
  return Array.from({ length: count }, (_, i) => ({
    content: `m${i} ` + "x".repeat(chars),
    role: i % 2 === 0 ? MessageRole.USER : MessageRole.ASSISTANT,
  }));
}

/** a summarizer that records what it was asked and answers with a short text naming the first message it saw */
function recorder(answer?: (messages: ApiChatMessageData[]) => string) {
  const calls: ApiChatMessageData[][] = [];

  return {
    calls,
    fn: async (messages: ApiChatMessageData[]) => {
      calls.push(messages);

      return answer ? answer(messages) : `S(${String(messages[0]?.content).slice(0, 4)})`;
    },
  };
}

beforeEach(() => {
  resetTokenScale();
  resetTrimMemory();
});

describe("reduceForSummary", () => {
  it("returns the very same array and makes no call when the messages fit", async () => {
    const messages = chat(6, 400);
    const r = recorder();

    expect(estimateRequestTokens(messages)).toBeLessThanOrEqual(LIMIT);
    expect(await reduceForSummary(messages, LIMIT, PROMPT, r.fn)).toBe(messages);
    expect(r.calls).toHaveLength(0);
    // and the caller's single call sees exactly what it saw before this change
    expect(fitForSummary(messages, LIMIT)).toEqual(fitForSummary(await reduceForSummary(messages, LIMIT, PROMPT, r.fn), LIMIT));
  });

  it("3x the window: several chunk calls, each within the window, order kept, one merge-ready result that fits", async () => {
    const messages = chat(60, 600);
    const total = estimateRequestTokens(messages);

    expect(total).toBeGreaterThan(LIMIT * 3);

    const r = recorder();
    const reduced = await reduceForSummary(messages, LIMIT, PROMPT, r.fn);

    expect(r.calls.length).toBeGreaterThanOrEqual(4);
    expect(r.calls.length).toBeLessThanOrEqual(8);

    for (const call of r.calls) expect(estimateRequestTokens(call)).toBeLessThanOrEqual(LIMIT);

    // every original message was given to exactly one chunk call, in order
    const seen = r.calls.flat().map((m) => String(m.content).split(" ")[0]);

    expect(seen).toEqual(messages.map((m) => String(m.content).split(" ")[0]));
    expect(estimateRequestTokens(reduced)).toBeLessThanOrEqual(LIMIT);
    expect(reduced).toHaveLength(r.calls.length);
    expect(reduced.map((m) => m.role)).toEqual(reduced.map(() => MessageRole.USER));
    expect(String(reduced[0].content).startsWith(CHUNK_SUMMARY_LABEL(1, r.calls.length))).toBe(true);
    expect(String(reduced[reduced.length - 1].content)).toContain(`S(m`);
  });

  it("keeps the leading system message in every chunk call and in the result", async () => {
    const messages = [{ content: "RULES", role: MessageRole.SYSTEM } as ApiChatMessageData, ...chat(60, 600)];
    const r = recorder();
    const reduced = await reduceForSummary(messages, LIMIT, PROMPT, r.fn);

    for (const call of r.calls) expect(call[0].content).toBe("RULES");

    expect(reduced[0].content).toBe("RULES");
    expect(r.calls.flat().filter((m) => m.role !== MessageRole.SYSTEM)).toHaveLength(60);
  });

  it("throws naming the part when a chunk summary comes back empty or blank", async () => {
    const messages = chat(60, 600);
    let n = 0;
    const fn = async () => {
      n++;

      return n === 2 ? "   " : "ok";
    };

    await expect(reduceForSummary(messages, LIMIT, PROMPT, fn)).rejects.toThrow("The summary of part 2 was empty");
  });

  it("keeps the call count near the ideal when the leading system messages nearly fill half the window", async () => {
    const limit = 1000;
    // a leading system note of about 45% of the window: kept (2x fits), but it squeezes the per-chunk budget
    const system: ApiChatMessageData = { content: "s".repeat(1575), role: MessageRole.SYSTEM };
    const messages = [system, ...chat(45, 350)];
    const total = estimateRequestTokens(messages);
    const r = recorder();

    await reduceForSummary(messages, limit, PROMPT, r.fn);

    // the budget never falls under 25% of the window, so the run needs at most about 4x the ideal calls
    expect(r.calls.length).toBeLessThanOrEqual(Math.ceil(total / (limit * 0.25)) + 3);
  });

  it("never separates a tool call from its results", () => {
    const messages: ApiChatMessageData[] = [];

    for (let i = 0; i < 20; i++) {
      messages.push({ content: "", role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: `c${i}`, type: "function" }] });
      messages.push({ content: "y".repeat(500), role: MessageRole.TOOL, tool_call_id: `c${i}` });
      messages.push({ content: "y".repeat(500), role: MessageRole.TOOL, tool_call_id: `c${i}b` });
    }

    for (const chunk of splitForSummary(messages, 700)) expect(chunk[0].role).toBe(MessageRole.ASSISTANT);
  });

  it("a failing middle chunk surfaces the error and no later chunk is asked", async () => {
    const messages = chat(60, 600);
    let n = 0;
    const calls: number[] = [];
    const fn = async () => {
      calls.push(++n);

      if (n === 2) throw new Error("summary model down");

      return "ok";
    };

    await expect(reduceForSummary(messages, LIMIT, PROMPT, fn)).rejects.toThrow("summary model down");
    expect(calls).toEqual([1, 2]);
  });

  it("repeats on the summaries when they still do not fit, and respects the round cap", async () => {
    const messages = chat(60, 600);
    // each chunk summary is as big as 0.4 of its chunk: it shrinks, but needs a second round
    const shrinking = recorder((m) => "z".repeat(Math.floor(estimateRequestTokens(m) * 4 * 0.4)));
    const twice = await reduceForSummary(messages, LIMIT, PROMPT, shrinking.fn);

    expect(shrinking.calls.length).toBeGreaterThan(splitForSummary(messages, LIMIT).length);
    expect(estimateRequestTokens(twice)).toBeLessThanOrEqual(LIMIT);

    // a summarizer that never shrinks: it stops at once (no loop), with at most MAX_SUMMARY_ROUNDS rounds of calls
    const stubborn = recorder((m) => "z".repeat(estimateRequestTokens(m) * 8));
    const out = await reduceForSummary(messages, LIMIT, PROMPT, stubborn.fn);
    const firstRound = splitForSummary(messages, LIMIT).length;

    expect(out.length).toBeGreaterThan(0);
    expect(stubborn.calls.length).toBeLessThanOrEqual(firstRound * 2 * MAX_SUMMARY_ROUNDS);
  });

  it("a single message bigger than the window is not split: the old cut applies", async () => {
    const messages: ApiChatMessageData[] = [{ content: "x".repeat(40000), role: MessageRole.USER }];
    const r = recorder();

    expect(await reduceForSummary(messages, LIMIT, PROMPT, r.fn)).toEqual(messages);
    expect(r.calls).toHaveLength(0);
  });
});
