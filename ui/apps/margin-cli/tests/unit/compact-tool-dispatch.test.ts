// C-469 W4: compact_context is offered to the model and asks the run's compactor to summarize before the next call.
import { COMPACT_TOOL, compactToolReply } from "@margin/agent-core";
import { describe, expect, it } from "vitest";
import { createRunTools } from "../../src/tools/index.js";
import type { ToolEnv } from "../../src/tools/index.js";

describe("compact_context in margin-cli", () => {
  it("runs through the tool list and calls the compactor", async () => {
    let asked = 0;
    const env = { clock: () => new Date(0), compact: () => ((asked += 1), { reply: compactToolReply() }), conversationId: "c", extraRoots: [], folder: null, home: null, live: [], modelUrl: "http://127.0.0.1:1", notes: {}, store: { storePorts: () => ({}) }, write: false } as unknown as ToolEnv;
    const tools = createRunTools([{ function: { name: COMPACT_TOOL, parameters: { properties: {}, type: "object" } }, type: "function" }] as never, env);
    const tool = tools.find((t) => t.definition.function.name === COMPACT_TOOL);

    expect(tool).toBeDefined();

    const result = await tool?.execute({ function: { arguments: "{}", name: COMPACT_TOOL }, id: "1", type: "function" } as never, { signal: new AbortController().signal } as never);

    expect(asked).toBe(1);
    expect(JSON.stringify(result)).toContain("before your next step");
  });
});
