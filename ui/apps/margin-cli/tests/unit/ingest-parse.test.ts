import { MessageRole, MessageType, type CoreMessage } from "@margin/agent-core";
import { describe, expect, it } from "vitest";
import { parseTurns } from "../../src/ingest.js";
import { parseSeedFile } from "../../src/seed.js";
import { OBSERVE_CONTENT_MAX, OBSERVE_MESSAGES_MAX, turnMessages } from "../../src/turn.js";

describe("parseTurns", () => {
  it("pairs each user line with the assistant line after it, with given or counted timestamps", () => {
    const turns = parseTurns('{"role":"user","content":"a","timestamp":50}\n{"role":"assistant","content":"b"}\n\n{"role":"user","content":"c"}\n{"role":"assistant","content":"d","timestamp":9000}\n', 1000);

    expect(turns.map((t) => [t.user.content, t.assistant.content])).toEqual([["a", "b"], ["c", "d"]]);
    expect(turns.map((t) => [t.user.timestamp, t.assistant.timestamp])).toEqual([[50, 1050], [2050, 9000]]);
  });

  it("says which line is wrong", () => {
    expect(() => parseTurns('{"role":"assistant","content":"a"}\n{"role":"assistant","content":"b"}', 0)).toThrow(/line 1: expected a user message/);
    expect(() => parseTurns('{"role":"user","content":"a"}', 0)).toThrow(/a user message must be followed by an assistant message/);
    expect(() => parseTurns("nope", 0)).toThrow(/line 1: not a JSON object/);
    expect(() => parseTurns('{"role":"user"}\n{"role":"assistant","content":"x"}', 0)).toThrow(/"content" must be text/);
  });
});

describe("parseSeedFile", () => {
  it("reads chats with their messages and an optional project", () => {
    const [chat] = parseSeedFile('{"id":"c1","name":"N","workspace":"hay","messages":[{"role":"user","content":"hi","timestamp":5}]}');

    expect(chat).toMatchObject({ id: "c1", name: "N", workspace: "hay", messages: [{ content: "hi", role: "user", timestamp: 5 }] });
  });

  it("names a chat with no name from its first message, as the app does: the first non-empty line", () => {
    const [chat] = parseSeedFile('{"id":"c1","messages":[{"role":"user","content":"\\n\\nPlan the launch party\\nwith a budget","timestamp":5}]}');

    expect(chat?.name).toBe("Plan the launch party");
    expect(parseSeedFile('{"id":"c2","messages":[]}')[0]?.name).toBe("c2");
  });

  it("refuses a message without a timestamp or with another role", () => {
    expect(() => parseSeedFile('{"id":"c","messages":[{"role":"user","content":"x"}]}')).toThrow(/timestamp/);
    expect(() => parseSeedFile('{"id":"c","messages":[{"role":"tool","content":"x","timestamp":1}]}')).toThrow(/role/);
    expect(() => parseSeedFile('{"messages":[]}')).toThrow(/"id" is required/);
  });
});

function msg(i: number, role: CoreMessage["role"], content = "t"): CoreMessage {
  return { children: [], content, convId: "c", id: `m${i}`, parent: null, role, timestamp: i, type: MessageType.TEXT };
}

describe("turnMessages (what the pin rules read)", () => {
  it("is the last real user message and what follows, clipped", () => {
    const turn = turnMessages([msg(1, MessageRole.USER), msg(2, MessageRole.ASSISTANT), msg(3, MessageRole.USER, "x".repeat(OBSERVE_CONTENT_MAX + 50)), msg(4, MessageRole.ASSISTANT)]);

    expect(turn.map((m) => m.id)).toEqual(["m3", "m4"]);
    expect(turn[0]?.content.length).toBe(OBSERVE_CONTENT_MAX);
  });

  it("keeps the user message and the newest messages when a turn is longer than the limit", () => {
    const long = [msg(0, MessageRole.USER), ...Array.from({ length: 100 }, (_, i) => msg(i + 1, MessageRole.ASSISTANT))];
    const turn = turnMessages(long);

    expect(turn).toHaveLength(OBSERVE_MESSAGES_MAX);
    expect(turn[0]?.id).toBe("m0");
    expect(turn.at(-1)?.id).toBe("m100");
  });

  it("is empty when nobody has written", () => {
    expect(turnMessages([msg(1, MessageRole.ASSISTANT)])).toEqual([]);
  });
});
