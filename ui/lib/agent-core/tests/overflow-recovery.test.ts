// C-468 step 2: when the server refuses a request as too big, the run must recover (learn the real size, shrink harder, send again), not stop.
import { beforeEach, describe, expect, it } from "vitest";
import { estimateRequestTokens, resetTrimMemory } from "../src/context-fit.js";
import { MessageRole } from "../src/enums.js";
import { MidRunCompactor } from "../src/midrun-compaction.js";
import { readOverflow, shrinkAfterOverflow } from "../src/overflow-recovery.js";
import { resetTokenScale, tokenScale } from "../src/token-scale.js";
import type { ApiChatMessageData } from "../src/types.js";

function toolLoop(steps: number, chars: number): ApiChatMessageData[] {
  const messages: ApiChatMessageData[] = [
    { content: "You are a coding assistant.", role: MessageRole.SYSTEM },
    { content: "Fix the bug in the loop.", role: MessageRole.USER },
  ];

  for (let i = 0; i < steps; i += 1) {
    messages.push({
      content: "",
      role: MessageRole.ASSISTANT,
      tool_calls: [{ function: { arguments: JSON.stringify({ path: `/repo/f${i}.ts` }), name: "read_file" }, id: `c${i}`, type: "function" }],
    });
    messages.push({ content: "x".repeat(chars), role: MessageRole.TOOL, tool_call_id: `c${i}` });
  }

  return messages;
}

beforeEach(() => {
  resetTokenScale();
  resetTrimMemory();
});

describe("readOverflow", () => {
  it("reads the app's error (contextInfo) and the CLI's error (message text)", () => {
    const app = Object.assign(new Error("x"), { contextInfo: { n_ctx: 65536, n_prompt_tokens: 80922 } });

    expect(readOverflow(app)).toEqual({ contextTokens: 65536, promptTokens: 80922 });
    expect(readOverflow(new Error("HTTP 400: request (80922 tokens) exceeds the available context size (65536 tokens), try increasing it"))).toEqual({
      contextTokens: 65536,
      promptTokens: 80922,
    });
  });

  it("is null for any other error", () => {
    expect(readOverflow(new Error("HTTP 500: boom"))).toBeNull();
    expect(readOverflow("nope")).toBeNull();
    expect(readOverflow(Object.assign(new Error("x"), { contextInfo: { n_ctx: 0, n_prompt_tokens: 0 } }))).toBeNull();
  });
});

describe("shrinkAfterOverflow", () => {
  it("learns the real size and returns a request that fits 60 percent of the window by the new estimate", () => {
    const sent = toolLoop(3, 58_000);
    const real = Math.round(estimateRequestTokens(sent) * 1.45);
    const shrunk = shrinkAfterOverflow(sent, { contextTokens: 65_536, promptTokens: real }, 0);

    expect(tokenScale()).toBeGreaterThan(1.3);
    expect(shrunk).not.toBeNull();
    expect(estimateRequestTokens(shrunk ?? [])).toBeLessThanOrEqual(Math.floor(65_536 * 0.6));
  });

  it("is null when there is nothing left to cut (the retry would send the same request)", () => {
    const tiny = toolLoop(0, 0);

    expect(shrinkAfterOverflow(tiny, { contextTokens: 100, promptTokens: 400 }, 0)).toBeNull();
  });
});

describe("MidRunCompactor.prepare with a forced limit", () => {
  it("summarizes below the forced size even when automatic compaction is off", async () => {
    const sent = toolLoop(8, 12_000);
    let summaries = 0;
    const compactor = new MidRunCompactor({
      enabled: () => false,
      extraTokens: () => 0,
      summarize: async () => {
        summaries += 1;

        return "Earlier: read six files.";
      },
      windowTokens: () => 65_536,
    });

    await compactor.prepare("c", sent);
    expect(summaries).toBe(0);

    const out = await compactor.prepare("c", sent, 1_000);

    expect(summaries).toBe(1);
    expect(estimateRequestTokens(out)).toBeLessThan(estimateRequestTokens(sent));
  });
});
