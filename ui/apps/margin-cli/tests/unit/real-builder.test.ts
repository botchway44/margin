import { EXPLAIN_INSTRUCTIONS, MessageRole, MessageType, type CoreMessage } from "@margin/agent-core";
import { describe, expect, it } from "vitest";
import { createRealBuilder } from "../../src/real-builder.js";
import type { ChatContext } from "../../src/request-builder.js";

const notes = { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "FOLDER", project: false, text: "MEMORY" };
const context: ChatContext = { conversationId: "c", notes, pinned: "PINS", settings: { backend_sampling: false }, windowTokens: null };

function user(content: string, extra: Partial<CoreMessage> = {}): CoreMessage {
  return { children: [], content, convId: "c", id: "u", parent: null, role: MessageRole.USER, timestamp: 1, type: MessageType.TEXT, ...extra };
}

describe("the real request builder", () => {
  const builder = createRealBuilder({ principles: "PRINCIPLES" });

  it("opens the system message with the principles, the drawings text, me/ and the folder, then the pins", () => {
    const [system, first] = builder.normalize({ ...context, branch: [user("hello")] });

    expect(system).toEqual({ content: `PRINCIPLES\n\n${EXPLAIN_INSTRUCTIONS}\n\nMEMORY\n\nFOLDER\n\nPINS`, role: "system" });
    expect(first).toEqual({ content: "hello", role: "user" });
  });

  it("leaves me/ out when the setting says so, as the app does", () => {
    const [system] = builder.normalize({ ...context, settings: { learningMemory: false }, branch: [user("x")] });

    expect(String(system?.content)).not.toContain("MEMORY");
    expect(String(system?.content)).toContain("FOLDER");
  });

  it("puts the pin note on the tail of the user message that carries it", () => {
    const [, second] = builder.normalize({ ...context, branch: [user("hello", { pinDelta: "<note>" })] });

    expect(second?.content).toBe("hello\n\n<note>");
  });

  it("writes the body in the app's order, with the model only when it is given, and no tools field for none", () => {
    const body = builder.finalize({ ...context, messages: [{ content: "hi", role: "user" }], tools: [] });

    expect(Object.keys(JSON.parse(JSON.stringify(body)))).toEqual(["messages", "return_progress", "sse_ping_interval", "stream", "reasoning_format", "reasoning_control", "backend_sampling", "timings_per_token"]);
    expect(builder.finalize({ ...context, messages: [], model: "m", tools: [] }).model).toBe("m");
  });

  it("reads sampling from the saved settings and turns max_tokens 0 into no limit", () => {
    const body = builder.finalize({ ...context, messages: [], settings: { max_tokens: 0, temperature: "0.3", top_k: 40 }, tools: [] });

    expect(body).toMatchObject({ max_tokens: -1, temperature: 0.3, top_k: 40 });
  });
});
