// --effort: the flag's value is parsed (effort.ts) and reaches the model call as a thinking token budget (thinking_budget_tokens, body.ts).
import { describe, expect, it } from "vitest";
import { builderFor, type CliDeps } from "../../src/cli.js";
import { parseEffort } from "../../src/effort.js";
import { createCliInference } from "../../src/inference.js";
import { createRealBuilder } from "../../src/real-builder.js";
import type { ChatContext, RequestBuilder } from "../../src/request-builder.js";
import type { StoreClient } from "../../src/store-client.js";

function sse(...chunks: unknown[]): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
}

const notes = { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "FOLDER", project: false, text: "MEMORY" };
const context: ChatContext = { conversationId: "c", notes, pinned: "PINS", settings: { backend_sampling: false }, windowTokens: null };

describe("parseEffort", () => {
  it("keeps undefined and the three levels", () => {
    expect(parseEffort(undefined)).toBeUndefined();
    expect(parseEffort("low")).toBe("low");
    expect(parseEffort("medium")).toBe("medium");
    expect(parseEffort("high")).toBe("high");
  });

  it("refuses anything else as a usage error", () => {
    expect(() => parseEffort("max")).toThrow("--effort must be low, medium or high");
    expect(() => parseEffort("HIGH")).toThrow("--effort must be low, medium or high");
    expect(() => parseEffort("")).toThrow("--effort must be low, medium or high");
  });
});

describe("--effort low reaches the request body", () => {
  async function bodyFor(effort?: string): Promise<string> {
    const bodies: string[] = [];
    const fetchImpl = (async (_url: unknown, init: { body: string }) => {
      bodies.push(init.body);

      return new Response(sse({ choices: [{ delta: { content: "ok" }, index: 0 }] }, { choices: [{ delta: {}, finish_reason: "stop", index: 0 }] }), { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const client = createCliInference({ builder: createRealBuilder({ effort, principles: "P" }), context, fetchImpl, modelUrl: "http://127.0.0.1:1", recorder: { record: () => {} } });

    for await (const event of client.stream({ messages: [{ content: "go", role: "user" }], tools: [] } as never)) void event;

    expect(bodies).toHaveLength(1);

    return bodies[0] ?? "";
  }

  it("sends the thinking budget of 512 tokens for low", async () => {
    expect(JSON.parse(await bodyFor("low"))).toMatchObject({ thinking_budget_tokens: 512 });
  });

  it("sends no budget field without the flag", async () => {
    expect(JSON.parse(await bodyFor())).not.toHaveProperty("thinking_budget_tokens");
  });
});

describe("builderFor carries --effort", () => {
  // a store fake with no socket: only the one call builderFor makes (cli.ts)
  const fakeStore = { defaultPrinciples: async () => "P" } as unknown as StoreClient;
  const deps: CliDeps = { err: () => {}, out: () => {}, untilStopped: async () => {} };

  async function bodyFor(builder: RequestBuilder): Promise<string> {
    const bodies: string[] = [];
    const fetchImpl = (async (_url: unknown, init: { body: string }) => {
      bodies.push(init.body);

      return new Response(sse({ choices: [{ delta: { content: "ok" }, index: 0 }] }, { choices: [{ delta: {}, finish_reason: "stop", index: 0 }] }), { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const client = createCliInference({ builder, context, fetchImpl, modelUrl: "http://127.0.0.1:1", recorder: { record: () => {} } });

    for await (const event of client.stream({ messages: [{ content: "go", role: "user" }], tools: [] } as never)) void event;

    expect(bodies).toHaveLength(1);

    return bodies[0] ?? "";
  }

  it("sends the thinking budget of 512 tokens that --effort low asks for", async () => {
    expect(JSON.parse(await bodyFor(await builderFor(fakeStore, deps, "low")))).toMatchObject({ thinking_budget_tokens: 512 });
  });

  it("sends no budget field without --effort", async () => {
    expect(JSON.parse(await bodyFor(await builderFor(fakeStore, deps)))).not.toHaveProperty("thinking_budget_tokens");
  });
});
