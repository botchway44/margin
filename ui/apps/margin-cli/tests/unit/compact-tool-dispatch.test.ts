// C-469 W4 / C-480: compact_context is offered to the model and asks the run's compactor for the answer; planned_tokens reaches it.
import { buildCompactToolDefinition, COMPACT_TOOL, compactToolReply } from "@margin/agent-core";
import { describe, expect, it } from "vitest";
import { StoreClient } from "../../src/store-client.js";
import { createRunTools } from "../../src/tools/index.js";
import type { ToolEnv } from "../../src/tools/index.js";

function envWith(compact: ToolEnv["compact"]): ToolEnv {
  return { clock: () => new Date(0), compact, conversationId: "c", extraRoots: [], folder: null, home: null, live: [], modelUrl: "http://127.0.0.1:1", notes: { allowed: [], aliases: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: "" }, store: new StoreClient("http://127.0.0.1:1"), write: false };
}

async function callCompact(env: ToolEnv, args: string) {
  const tool = createRunTools([buildCompactToolDefinition()], env).find((t) => t.definition.function.name === COMPACT_TOOL);

  expect(tool).toBeDefined();

  return tool?.execute({ function: { arguments: args, name: COMPACT_TOOL }, id: "1", type: "function" }, { pauseTimeout: () => () => undefined, signal: new AbortController().signal, update: () => undefined });
}

describe("compact_context in margin-cli", () => {
  it("runs through the tool list, asks the compactor and returns its answer", async () => {
    const asked: number[] = [];
    const result = await callCompact(envWith((planned) => (asked.push(planned), { reply: compactToolReply() })), "{}");

    expect(asked).toEqual([0]);
    expect(JSON.stringify(result)).toContain("before your next step");
  });

  it("passes what the model says its next step needs, and returns the refusal as it is", async () => {
    const asked: number[] = [];
    const result = await callCompact(envWith((planned) => (asked.push(planned), { reply: "No need yet: about 20k tokens used" })), '{"planned_tokens": 12000}');

    expect(asked).toEqual([12000]);
    expect(JSON.stringify(result)).toContain("No need yet");
  });
});
