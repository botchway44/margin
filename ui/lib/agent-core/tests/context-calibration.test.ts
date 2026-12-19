// C-468: a long chat must never die with "request exceeds the available context size".
// The size estimate is characters / 3.5; the correction factor (token-scale.ts) used to be learned only from a REFUSED request,
// so until a chat had crashed once every check (the mid-run compactor at 70%, fitToContext at 85%) believed a code-heavy request
// was far smaller than the server would count it. These tests pin the calibration from SUCCESSFUL replies.
import { beforeEach, describe, expect, it } from "vitest";
import { calibrateFromReply } from "../src/calibration.js";
import { fitToContext, estimateRequestTokens, resetTrimMemory } from "../src/context-fit.js";
import { MessageRole } from "../src/enums.js";
import { MidRunCompactor } from "../src/midrun-compaction.js";
import { resetTokenScale, tokenScale } from "../src/token-scale.js";
import type { ApiChatMessageData } from "../src/types.js";

const WINDOW = 65_536;

/** A tool loop: a short system message, then `steps` steps each reading a file of `chars` characters. */
function toolLoop(steps: number, chars: number): ApiChatMessageData[] {
  const messages: ApiChatMessageData[] = [
    { content: "You are a coding assistant.", role: MessageRole.SYSTEM },
    { content: "Fix the bug in the loop.", role: MessageRole.USER },
  ];

  for (let i = 0; i < steps; i += 1) {
    messages.push({
      content: "",
      role: MessageRole.ASSISTANT,
      tool_calls: [{ function: { arguments: JSON.stringify({ path: `/repo/file${i}.ts` }), name: "read_file" }, id: `call${i}`, type: "function" }],
    });
    messages.push({ content: `${"x".repeat(chars)}`, role: MessageRole.TOOL, tool_call_id: `call${i}` });
  }

  return messages;
}

beforeEach(() => {
  resetTokenScale();
  resetTrimMemory();
});

describe("calibrateFromReply: the scale is learned from successful replies", () => {
  it("raises the scale when the server counted more than the estimate said", () => {
    const sent = toolLoop(3, 50_000);
    const estimated = estimateRequestTokens(sent);

    // the server counted 45 percent more than we estimated (code and tool output use more tokens per character than prose)
    const real = Math.round(estimated * 1.45);

    expect(calibrateFromReply({ cache_n: real - 1000, prompt_n: 1000 }, sent, 0)).toBe(true);
    expect(tokenScale()).toBeGreaterThan(1.4);
    expect(tokenScale()).toBeLessThan(1.5);
  });

  it("changes nothing when the estimate was close, or the server sent no counts", () => {
    const sent = toolLoop(3, 50_000);
    const estimated = estimateRequestTokens(sent);

    expect(calibrateFromReply({ cache_n: 0, prompt_n: Math.round(estimated * 1.05) }, sent, 0)).toBe(false);
    expect(calibrateFromReply(undefined, sent, 0)).toBe(false);
    expect(calibrateFromReply({}, sent, 0)).toBe(false);
    expect(tokenScale()).toBe(1);
  });

  it("counts the tool definitions and notes the request carried (extraTokens) in the estimate", () => {
    const sent = toolLoop(1, 3_500);
    const estimated = estimateRequestTokens(sent);

    // real = estimate + 1500 of tool definitions: nothing to learn
    expect(calibrateFromReply({ cache_n: 0, prompt_n: estimated + 1500 }, sent, 1500)).toBe(false);
    expect(tokenScale()).toBe(1);
  });
});

describe("the same request, before and after calibration", () => {
  const limit = Math.floor(WINDOW * 0.85);

  it("fitToContext leaves a request the estimate calls small enough, then trims it once the scale is learned", () => {
    const sent = toolLoop(3, 58_000);

    expect(estimateRequestTokens(sent)).toBeLessThan(limit);
    // before: believed to fit, so nothing is trimmed (the server would count about 72k: overflow)
    expect(fitToContext(sent, limit)).toBe(sent);

    calibrateFromReply({ cache_n: 0, prompt_n: Math.round(estimateRequestTokens(sent) * 1.45) }, sent, 0);
    resetTrimMemory();

    const fitted = fitToContext(sent, limit);

    expect(fitted).not.toBe(sent);
    expect(estimateRequestTokens(fitted)).toBeLessThanOrEqual(limit);
  });

  it("the mid-run compactor starts compacting at 70 percent of the REAL size once the scale is learned", async () => {
    const sent = toolLoop(5, 28_000);
    let summaries = 0;
    const compactor = new MidRunCompactor({
      enabled: () => true,
      extraTokens: () => 1500,
      summarize: async () => {
        summaries += 1;

        return "Earlier work: read five files.";
      },
      windowTokens: () => WINDOW,
    });

    expect(estimateRequestTokens(sent) + 1500).toBeLessThan(WINDOW * 0.7);
    await compactor.prepare("chat", sent);
    expect(summaries).toBe(0);

    calibrateFromReply({ cache_n: 0, prompt_n: Math.round((estimateRequestTokens(sent) + 1500) * 1.45) }, sent, 1500);
    await compactor.prepare("chat", sent);
    expect(summaries).toBe(1);
  });
});
