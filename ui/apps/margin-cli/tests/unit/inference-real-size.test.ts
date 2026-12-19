// C-468 slice C: the CLI loop hands each reply's real prompt size to the shared mid-run compactor, so the next call's check starts from it.
import { MidRunCompactor, resetTokenScale } from "@margin/agent-core";
import { beforeEach, describe, expect, it } from "vitest";
import { createCliInference } from "../../src/inference.js";
import type { ChatContext, ChatRequestBody, RequestBuilder } from "../../src/request-builder.js";

function sse(...chunks: unknown[]): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
}

beforeEach(() => resetTokenScale());

function loop(steps: number): { content: string; role: "assistant" | "tool" | "user" | "system"; tool_call_id?: string; tool_calls?: unknown[] }[] {
  const messages: { content: string; role: "assistant" | "tool" | "user" | "system"; tool_call_id?: string; tool_calls?: unknown[] }[] = [
    { content: "You are a coding assistant.", role: "system" },
    { content: "Fix it.", role: "user" },
  ];

  for (let i = 0; i < steps; i += 1) {
    messages.push({ content: "", role: "assistant", tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: `c${i}`, type: "function" }] });
    messages.push({ content: "y".repeat(16_000), role: "tool", tool_call_id: `c${i}` });
  }

  return messages;
}

describe("createCliInference feeds the real prompt size to the mid-run compactor", () => {
  it("compacts the next call when the first reply's real size is over the point although the estimate is not", async () => {
    let summaries = 0;
    const midRun = new MidRunCompactor({
      enabled: () => true,
      extraTokens: () => 1500,
      summarize: async () => {
        summaries += 1;

        return "Earlier: read files.";
      },
      windowTokens: () => 65_536,
    });
    const builder = { finalize: (): ChatRequestBody => ({ messages: [], model: "m", stream: true }), normalize: () => [] } as unknown as RequestBuilder;
    const fetchImpl = (async () =>
      new Response(sse({ choices: [{ delta: { content: "ok" }, index: 0 }] }, { choices: [{ delta: {}, finish_reason: "stop", index: 0 }], timings: { cache_n: 20_000, predicted_n: 3, prompt_n: 38_000 } }), {
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const client = createCliInference({
      builder,
      context: { conversationId: "c" } as unknown as ChatContext,
      fetchImpl,
      midRun,
      modelUrl: "http://127.0.0.1:1",
      recorder: { record: () => {} },
    });
    const messages = loop(8);

    for await (const event of client.stream({ messages, tools: [] } as never)) void event;
    expect(summaries).toBe(0);

    for await (const event of client.stream({ messages, tools: [] } as never)) void event;
    expect(summaries).toBe(1);
  });
});
