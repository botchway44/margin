// Hand-worked numbers. One 3,500-character message is 1,000 tokens (3.5 characters per token, scale 1).
import { MessageRole, MessageType, type CoreMessage } from "@margin/agent-core";
import { describe, expect, it } from "vitest";
import { defaultCompaction, estimateBranchTokens, preserveFor, shouldCompact } from "../../src/compaction.js";

const BIG = "x".repeat(3500);

function chat(count: number, size = BIG): CoreMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    children: [],
    content: size,
    convId: "c",
    id: `m${i}`,
    parent: i ? `m${i - 1}` : null,
    role: i % 2 === 0 ? MessageRole.USER : MessageRole.ASSISTANT,
    timestamp: 1000 + i,
    type: MessageType.TEXT,
  }));
}

describe("the auto-compaction decision", () => {
  const eight = chat(8); // 8 steps of 1,000 tokens = 8,000 tokens

  it("estimates the branch as the messages plus the notes and the text about to be sent", () => {
    expect(estimateBranchTokens(eight, 0, 0)).toBe(8000);
    expect(estimateBranchTokens(eight, 350, 0)).toBe(8100);
    expect(estimateBranchTokens(eight, 350, 3500)).toBe(9100);
  });

  it("keeps as many steps as fit in 3,000 tokens: 3 of 8", () => {
    expect(preserveFor(eight, defaultCompaction(10000))).toBe(3);
    expect(preserveFor(eight, { ...defaultCompaction(10000), preserveTokens: 100000, preserveSteps: 5 })).toBe(5);
    expect(preserveFor(eight, { ...defaultCompaction(10000), preserveSteps: 2 })).toBe(2);
  });

  it("fires only above window x threshold", () => {
    const at = (window: number, threshold: number, extra = 0) => shouldCompact(eight, 0, extra, defaultCompaction(window, threshold));

    expect(at(10000, 0.7).fire).toBe(true); // 8000 > 7000
    expect(at(10000, 0.7).limitTokens).toBe(7000);
    expect(at(12000, 0.7).fire).toBe(false); // 8000 <= 8400
    expect(at(10000, 0.8).fire).toBe(false); // 8000 is not above 8000
    expect(at(10000, 0.8, 3500).fire).toBe(true); // the new message pushes it to 9000
    expect(at(10000, 0.8, 3500).estimatedTokens).toBe(9000);
  });

  it("the default share is 0.7", () => {
    expect(defaultCompaction(10000).threshold).toBe(0.7);
  });

  it("never fires when there is nothing before the kept steps", () => {
    const three = chat(3); // all three are kept: nothing to summarize

    const verdict = shouldCompact(three, 0, 0, defaultCompaction(1000, 0.1));

    expect(verdict.compactable).toBe(false);
    expect(verdict.fire).toBe(false);
  });

  it("counts only what is after the last compaction", () => {
    const node: CoreMessage = { ...chat(1)[0]!, content: "short summary", id: "node", kept: 0, role: MessageRole.USER, type: MessageType.COMPACTION };
    const after = [...eight, node, ...chat(2).map((m, i) => ({ ...m, id: `n${i}`, parent: i ? "n0" : "node" }))];

    // the framed summary is short, then two messages of 1,000 tokens
    expect(estimateBranchTokens(after, 0, 0)).toBeGreaterThan(2000);
    expect(estimateBranchTokens(after, 0, 0)).toBeLessThan(2100);
  });
});
