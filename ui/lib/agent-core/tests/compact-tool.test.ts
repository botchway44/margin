// C-469 W4: the model can ask for its own context to be compacted (the tool sets a flag; the next model call compacts the run).
import { describe, expect, it } from "vitest";
import { buildCompactToolDefinition, COMPACT_TOOL, compactToolReply } from "../src/compact-tool.js";
import { MessageRole } from "../src/enums.js";
import { MidRunCompactor } from "../src/midrun-compaction.js";
import type { ApiChatMessageData } from "../src/types.js";

function toolLoop(steps: number, chars: number): ApiChatMessageData[] {
  const messages: ApiChatMessageData[] = [
    { content: "You are a coding assistant.", role: MessageRole.SYSTEM },
    { content: "Fix the bug.", role: MessageRole.USER },
  ];

  for (let i = 0; i < steps; i += 1) {
    messages.push({ content: "", role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: `c${i}`, type: "function" }] });
    messages.push({ content: "x".repeat(chars), role: MessageRole.TOOL, tool_call_id: `c${i}` });
  }

  return messages;
}

describe("compact_context tool", () => {
  it("has a definition with no required arguments", () => {
    const definition = buildCompactToolDefinition();

    expect(definition.function.name).toBe(COMPACT_TOOL);
    expect(definition.function.name).toBe("compact_context");
    expect(definition.function.parameters).toMatchObject({ type: "object" });
    expect(definition.function.parameters.required ?? []).toEqual([]);
  });

  it("says that the compaction happens before the next step", () => {
    expect(compactToolReply()).toMatch(/before your next step/);
  });
});

describe("MidRunCompactor.requestCompaction", () => {
  function make() {
    let summaries = 0;
    const compactor = new MidRunCompactor({
      enabled: () => true,
      extraTokens: () => 0,
      summarize: async () => {
        summaries += 1;

        return "Earlier: read files.";
      },
      windowTokens: () => 65_536,
    });

    return { compactor, summaries: () => summaries };
  }

  it("compacts the next call even though the run is far under the automatic point, once", async () => {
    const { compactor, summaries } = make();
    const sent = toolLoop(8, 12_000);

    await compactor.prepare("c", sent);
    expect(summaries()).toBe(0);

    compactor.requestCompaction("c");

    const out = await compactor.prepare("c", sent);

    expect(summaries()).toBe(1);
    expect(JSON.stringify(out)).toContain("Earlier: read files.");

    await compactor.prepare("c", toolLoop(8, 12_000));
    expect(summaries()).toBe(1);
  });

  it("does nothing for another chat, and nothing when there is too little to summarize", async () => {
    const { compactor, summaries } = make();

    compactor.requestCompaction("other");
    await compactor.prepare("c", toolLoop(8, 12_000));
    expect(summaries()).toBe(0);

    compactor.requestCompaction("c");
    await compactor.prepare("c", toolLoop(1, 100));
    expect(summaries()).toBe(0);
  });
});
