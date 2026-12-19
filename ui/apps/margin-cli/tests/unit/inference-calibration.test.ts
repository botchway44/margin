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

describe("createCliInference when the server refuses the request as too big (C-468)", () => {
  it("shrinks and sends again, and the run goes on", async () => {
    const big = Array.from({ length: 6 }, (_, i) => [
      { content: "", role: "assistant" as const, tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: `c${i}`, type: "function" as const }] },
      { content: "y".repeat(40_000), role: "tool" as const, tool_call_id: `c${i}` },
    ]).flat();
    const messages = [{ content: "sys", role: "system" as const }, { content: "go", role: "user" as const }, ...big];
    const sizes: number[] = [];
    const builder = {
      finalize: (input: { messages: unknown[] }): ChatRequestBody => ({ messages: input.messages, model: "m", stream: true }) as unknown as ChatRequestBody,
      normalize: () => [],
    } as unknown as RequestBuilder;
    let calls = 0;
    const fetchImpl = (async (_url: unknown, init: { body: string }) => {
      calls += 1;
      sizes.push(init.body.length);

      if (calls === 1) {
        return new Response(JSON.stringify({ error: { message: "request (80922 tokens) exceeds the available context size (65536 tokens), try increasing it", type: "exceed_context_size_error" } }), { status: 400 });
      }

      return new Response(sse({ choices: [{ delta: { content: "done" }, index: 0 }] }, { choices: [{ delta: {}, finish_reason: "stop", index: 0 }] }), { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const client = createCliInference({ builder, context: { conversationId: "c" } as unknown as ChatContext, fetchImpl, modelUrl: "http://127.0.0.1:1", recorder: { record: () => {} } });
    const events: unknown[] = [];

    for await (const event of client.stream({ messages, tools: [] } as never)) events.push(event);

    expect(calls).toBe(2);
    expect(sizes[1]).toBeLessThan(sizes[0]);
    expect(JSON.stringify(events)).toContain("done");
  });

  it("gives up after two tries and shows the server's error", async () => {
    const messages = [{ content: "sys", role: "system" as const }, { content: "go", role: "user" as const }];
    const builder = { finalize: (): ChatRequestBody => ({ messages: [], model: "m", stream: true }), normalize: () => [] } as unknown as RequestBuilder;
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;

      return new Response(JSON.stringify({ error: { message: "request (80922 tokens) exceeds the available context size (65536 tokens)" } }), { status: 400 });
    }) as unknown as typeof fetch;
    const client = createCliInference({ builder, context: { conversationId: "c" } as unknown as ChatContext, fetchImpl, modelUrl: "http://127.0.0.1:1", recorder: { record: () => {} } });

    await expect((async () => { for await (const event of client.stream({ messages, tools: [] } as never)) void event; })()).rejects.toThrow(/exceeds the available context size/);
    expect(calls).toBeLessThanOrEqual(3);
  });
});

describe("createCliInference when the model wrote a malformed tool call (C-471)", () => {
  it("tells the model and sends again instead of ending the run", async () => {
    const messages = [{ content: "sys", role: "system" as const }, { content: "go", role: "user" as const }];
    const bodies: string[] = [];
    const builder = {
      finalize: (input: { messages: unknown[] }): ChatRequestBody => ({ messages: input.messages, model: "m", stream: true }) as unknown as ChatRequestBody,
      normalize: () => [],
    } as unknown as RequestBuilder;
    let calls = 0;
    const fetchImpl = (async (_url: unknown, init: { body: string }) => {
      calls += 1;
      bodies.push(init.body);

      if (calls === 1) {
        return new Response(JSON.stringify({ error: { code: 500, message: "Failed to parse tool call arguments as JSON: [json.exception.parse_error.101] parse error at line 1, column 1108", type: "server_error" } }), { status: 500 });
      }

      return new Response(sse({ choices: [{ delta: { content: "fixed" }, index: 0 }] }, { choices: [{ delta: {}, finish_reason: "stop", index: 0 }] }), { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const client = createCliInference({ builder, context: { conversationId: "c" } as unknown as ChatContext, fetchImpl, modelUrl: "http://127.0.0.1:1", recorder: { record: () => {} } });
    const events: unknown[] = [];

    for await (const event of client.stream({ messages, tools: [] } as never)) events.push(event);

    expect(calls).toBe(2);
    expect(bodies[0]).not.toContain("malformed");
    expect(bodies[1]).toContain("malformed");
    expect(JSON.stringify(events)).toContain("fixed");
  });
});
