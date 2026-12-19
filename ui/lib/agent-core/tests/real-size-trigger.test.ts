// C-468 slice C: the mid-run trigger uses the server's REAL prompt size of the last reply plus an estimate of what was added since.
import { describe, expect, it } from "vitest";
import { estimateRequestTokens } from "../src/context-fit.js";
import { MessageRole } from "../src/enums.js";
import { MidRunCompactor } from "../src/midrun-compaction.js";
import type { ApiChatMessageData } from "../src/types.js";

const WINDOW = 65_536;
const EXTRA = 1500;

function step(i: number, chars: number): ApiChatMessageData[] {
  return [
    { content: "", role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: `c${i}`, type: "function" }] },
    { content: "x".repeat(chars), role: MessageRole.TOOL, tool_call_id: `c${i}` },
  ];
}

/** about `tokens` estimated tokens in 8 steps */
function run(tokens: number): ApiChatMessageData[] {
  const messages: ApiChatMessageData[] = [
    { content: "You are a coding assistant.", role: MessageRole.SYSTEM },
    { content: "Fix the bug.", role: MessageRole.USER },
  ];
  const per = Math.floor((tokens - EXTRA) / 8);

  for (let i = 0; i < 8; i += 1) messages.push(...step(i, Math.floor(per * 3.5)));

  return messages;
}

function make(threshold = 0.7) {
  let summaries = 0;
  const compactor = new MidRunCompactor({
    enabled: () => true,
    extraTokens: () => EXTRA,
    summarize: async () => {
      summaries += 1;

      return "Earlier: read files.";
    },
    threshold: () => threshold,
    windowTokens: () => WINDOW,
  });

  return { compactor, summaries: () => summaries };
}

describe("mid-run trigger on the real prompt size", () => {
  it("setup: the run estimates near 40k", () => {
    const e = estimateRequestTokens(run(40_000)) + EXTRA;

    expect(e).toBeGreaterThan(38_000);
    expect(e).toBeLessThan(42_000);
  });

  it("a real size of 58k against an estimate of 40k compacts at 70% of 65,536", async () => {
    const { compactor, summaries } = make();
    const messages = run(40_000);

    await compactor.prepare("c", messages);
    compactor.observeReply("c", { cache_n: 30_000, prompt_n: 28_000 });
    await compactor.prepare("c", messages);
    expect(summaries()).toBe(1);
  });

  it("the same estimate alone does not compact (control)", async () => {
    const { compactor, summaries } = make();
    const messages = run(40_000);

    await compactor.prepare("c", messages);
    await compactor.prepare("c", messages);
    expect(summaries()).toBe(0);
  });

  it("does not compact when the real size is under a 90% threshold", async () => {
    const { compactor, summaries } = make(0.9);
    const messages = run(40_000);

    await compactor.prepare("c", messages);
    compactor.observeReply("c", { prompt_n: 58_000 });
    await compactor.prepare("c", messages);
    expect(summaries()).toBe(0);
  });

  it("counts what was added since the reply (new tool result) on top of the real size", async () => {
    const { compactor, summaries } = make();
    const messages = run(30_000);

    await compactor.prepare("c", messages);
    // real 40k is under 45,875; the new result adds about 8k estimated, so 48k is over it
    compactor.observeReply("c", { prompt_n: 40_000 });
    await compactor.prepare("c", [...messages, ...step(99, 28_000)]);
    expect(summaries()).toBe(1);
  });

  it("an added result that keeps the total under the point does not compact", async () => {
    const { compactor, summaries } = make();
    const messages = run(30_000);

    await compactor.prepare("c", messages);
    compactor.observeReply("c", { prompt_n: 40_000 });
    await compactor.prepare("c", [...messages, ...step(99, 3_500)]);
    expect(summaries()).toBe(0);
  });

  it("no real size yet (first request): the estimate decides, as before", async () => {
    const { compactor, summaries } = make();

    await compactor.prepare("c", run(52_000));
    expect(summaries()).toBe(1);
  });

  it("a reply without counts teaches nothing", async () => {
    const { compactor, summaries } = make();
    const messages = run(40_000);

    await compactor.prepare("c", messages);
    compactor.observeReply("c", {});
    compactor.observeReply("c", undefined);
    await compactor.prepare("c", messages);
    expect(summaries()).toBe(0);
  });

  it("the real size is used once: after a compaction a stale big number does not trigger again", async () => {
    const { compactor, summaries } = make();
    const messages = run(40_000);

    await compactor.prepare("c", messages);
    compactor.observeReply("c", { prompt_n: 58_000 });
    await compactor.prepare("c", messages);
    expect(summaries()).toBe(1);
    // no new reply was counted: the old 58k must not be applied to the shrunken request
    await compactor.prepare("c", [...messages, ...step(50, 350)]);
    expect(summaries()).toBe(1);
  });

  it("a reply for a request that was forced smaller (overflow retry) is not kept as the real size", async () => {
    const { compactor, summaries } = make();
    const messages = run(40_000);

    await compactor.prepare("c", messages, 20_000);
    compactor.observeReply("c", { prompt_n: 58_000 });
    await compactor.prepare("c", messages);
    expect(summaries()).toBe(1 /* only the forced one */);
  });

  it("a real size is dropped when the list is shorter than the one it measured (history rewritten)", async () => {
    const { compactor, summaries } = make();
    const messages = run(40_000);

    await compactor.prepare("c", messages);
    compactor.observeReply("c", { prompt_n: 58_000 });
    await compactor.prepare("c", messages.slice(0, 6));
    expect(summaries()).toBe(0);
  });

  it("a reset forgets the real size", async () => {
    const { compactor, summaries } = make();
    const messages = run(40_000);

    await compactor.prepare("c", messages);
    compactor.observeReply("c", { prompt_n: 58_000 });
    compactor.reset("c");
    await compactor.prepare("c", messages);
    expect(summaries()).toBe(0);
  });
});
