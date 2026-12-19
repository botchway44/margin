// C-469 W1: the model is told how full its window is, so a small model can manage it (the budget is shown, never hidden).
import { beforeEach, describe, expect, it } from "vitest";
import { breakdownRequest, GAUGE_FROM, gaugeNote, withGauge } from "../src/context-gauge.js";
import { estimateRequestTokens } from "../src/context-fit.js";
import { MessageRole } from "../src/enums.js";
import { finalizeRequest } from "../src/request/normalize.js";
import { resetTokenScale } from "../src/token-scale.js";
import type { ApiChatMessageData } from "../src/types.js";

const WINDOW = 10_000;

function loop(toolChars: number): ApiChatMessageData[] {
  return [
    { content: "s".repeat(3_500), role: MessageRole.SYSTEM },
    { content: "Fix the bug.", role: MessageRole.USER },
    { content: "", role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: "a", type: "function" }] },
    { content: "t".repeat(toolChars), role: MessageRole.TOOL, tool_call_id: "a" },
  ];
}

beforeEach(() => resetTokenScale());

describe("breakdownRequest", () => {
  it("splits the request into instructions, chat and tool results, and they add up to the estimate", () => {
    const messages = loop(7_000);
    const b = breakdownRequest(messages, 0);

    expect(b.instructions).toBeGreaterThan(900);
    expect(b.toolResults).toBeGreaterThan(1_900);
    expect(b.chat).toBeGreaterThan(0);
    expect(b.instructions + b.chat + b.toolResults).toBe(estimateRequestTokens(messages));
    expect(b.total).toBe(estimateRequestTokens(messages));
  });

  it("counts what the request carries besides the messages (tool definitions) in the total", () => {
    expect(breakdownRequest(loop(0), 1_500).total).toBe(breakdownRequest(loop(0), 0).total + 1_500);
  });
});

describe("gaugeNote", () => {
  it("is null while the request is under the point where the gauge starts", () => {
    expect(GAUGE_FROM).toBe(0.5);
    expect(gaugeNote(breakdownRequest(loop(2_000), 0), WINDOW)).toBeNull();
  });

  it("names the share used, the window and each part once the request passes it", () => {
    const note = gaugeNote(breakdownRequest(loop(15_000), 0), WINDOW) ?? "";

    expect(note).toMatch(/^\[context \d+% /);
    expect(note).toContain("of 10k");
    expect(note).toContain("tool results");
    expect(note).toContain("small part");
    expect(note).toContain("compact_context");
  });

  it("is null when the window is unknown", () => {
    expect(gaugeNote(breakdownRequest(loop(15_000), 0), null)).toBeNull();
  });
});

describe("withGauge", () => {
  it("adds the note to the end of the newest tool result and changes nothing else", () => {
    const messages = loop(15_000);
    const out = withGauge(messages, WINDOW, 0);

    expect(out).not.toBe(messages);
    expect((out[3].content as string).startsWith("t".repeat(15_000))).toBe(true);
    expect((out[3].content as string).endsWith("]")).toBe(true);
    expect(out[3].content).not.toBe(messages[3].content);
    expect(out.slice(0, 3)).toEqual(messages.slice(0, 3));
    expect(messages[3].content).toBe("t".repeat(15_000));
  });

  it("leaves a request alone when it is small, when the window is unknown, or when the last message is not a tool result", () => {
    const small = loop(2_000);
    const big = loop(15_000);
    const ends = [...big, { content: "ok", role: MessageRole.ASSISTANT }] as ApiChatMessageData[];

    expect(withGauge(small, WINDOW, 0)).toBe(small);
    expect(withGauge(big, null, 0)).toBe(big);
    expect(withGauge(ends, WINDOW, 0)).toBe(ends);
  });
});

describe("finalizeRequest", () => {
  it("carries the gauge on the newest tool result of the body it builds", () => {
    const body = finalizeRequest({ messages: loop(15_000), options: {}, settings: { compactionAuto: false }, windowTokens: WINDOW });
    const last = body.messages[body.messages.length - 1];

    expect(String(last.content)).toContain("[context ");
  });
});

describe("a removed tool result says what it was (C-469 W3)", () => {
  it("names the call that made it, so the model knows what to ask for again", async () => {
    const { fitToContext, resetTrimMemory } = await import("../src/context-fit.js");

    resetTrimMemory();

    const messages: ApiChatMessageData[] = [
      { content: "sys", role: MessageRole.SYSTEM },
      { content: "go", role: MessageRole.USER },
      ...[0, 1, 2, 3, 4, 5].flatMap((i): ApiChatMessageData[] => [
        { content: "", role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: JSON.stringify({ path: `/repo/f${i}.ts` }), name: "read_file" }, id: `c${i}`, type: "function" }] },
        { content: "x".repeat(20_000), role: MessageRole.TOOL, tool_call_id: `c${i}` },
      ]),
    ];
    const out = fitToContext(messages, 8_000);
    const stubbed = out.filter((m) => m.role === MessageRole.TOOL && String(m.content).startsWith("[This tool result was removed"));

    expect(stubbed.length).toBeGreaterThan(0);
    expect(String(stubbed[0].content)).toContain('read_file {"path":"/repo/f0.ts"}');
    expect(String(stubbed[0].content)).toContain("20000 characters");
  });
});
