// C-468: the CLI's model client teaches the token scale from every successful reply (not only from a refused request).
import { estimateRequestTokens, resetTokenScale, tokenScale, type ApiChatMessageData } from "@margin/agent-core";
import { beforeEach, describe, expect, it } from "vitest";
import { createCliInference } from "../../src/inference.js";
import type { ChatContext, ChatRequestBody, RequestBuilder } from "../../src/request-builder.js";
import { toApiMessages } from "../../src/convert.js";

function sse(...chunks: unknown[]): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
}

beforeEach(() => resetTokenScale());

describe("createCliInference", () => {
  it("raises the token scale when the reply's counts show the request was bigger than estimated", async () => {
    const messages = [
      { content: "You are a coding assistant.", role: "system" as const },
      { content: "x".repeat(70_000), role: "user" as const },
    ];
    const estimated = estimateRequestTokens(toApiMessages(messages) as ApiChatMessageData[]) + 1500;
    const real = Math.round(estimated * 1.45);
    const builder = { finalize: (): ChatRequestBody => ({ messages: [], model: "m", stream: true }), normalize: () => [] } as unknown as RequestBuilder;
    const fetchImpl = (async () =>
      new Response(sse({ choices: [{ delta: { content: "ok" }, index: 0 }] }, { choices: [{ delta: {}, finish_reason: "stop", index: 0 }], timings: { cache_n: 0, predicted_n: 3, prompt_n: real } }), {
        headers: { "content-type": "text/event-stream" },
      })) as unknown as typeof fetch;
    const client = createCliInference({
      builder,
      context: { conversationId: "c" } as unknown as ChatContext,
      fetchImpl,
      modelUrl: "http://127.0.0.1:1",
      recorder: { record: () => {} },
    });

    for await (const event of client.stream({ messages, tools: [] } as never)) void event;

    expect(tokenScale()).toBeGreaterThan(1.3);
  });
});
