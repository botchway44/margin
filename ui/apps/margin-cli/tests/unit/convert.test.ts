import { ContentPartType, type ApiChatMessageData } from "@margin/agent-core";
import type { Message, ToolCall } from "@ggml-org/llama-harness";
import { describe, expect, it } from "vitest";
import { toApiMessages, toHarnessMessages } from "../../src/convert.js";

describe("the two spellings of a request message", () => {
  it("an assistant message that only made tool calls has no content, and stays so in JSON (as the app's request does)", () => {
    const calls: ToolCall[] = [{ function: { arguments: "{}", name: "notebook_index" }, id: "c1", type: "function" }];
    const api = toApiMessages([{ role: "assistant", tool_calls: calls }]);

    expect(JSON.stringify(api[0])).toBe('{"role":"assistant","tool_calls":[{"function":{"arguments":"{}","name":"notebook_index"},"id":"c1","type":"function"}]}');
  });

  it("keeps text, an empty string and tool results as they are", () => {
    const api = toApiMessages([{ content: "", role: "assistant" }, { content: "hi", role: "user" }, { content: "result", role: "tool", tool_call_id: "c1" }]);

    expect(api).toEqual([{ content: "", role: "assistant" }, { content: "hi", role: "user" }, { content: "result", role: "tool", tool_call_id: "c1" }]);
  });

  it("maps content parts, and leaves out an audio format the request cannot carry", () => {
    const api = toApiMessages([{ content: [{ text: "a", type: "text" }, { image_url: { url: "u" }, type: "image_url" }, { input_audio: { data: "d", format: "ogg" }, type: "input_audio" }, { input_audio: { data: "d", format: "wav" }, type: "input_audio" }], role: "user" }]);

    expect(api[0]?.content).toEqual([{ text: "a", type: ContentPartType.TEXT }, { image_url: { url: "u" }, type: ContentPartType.IMAGE_URL }, { input_audio: { data: "d", format: "wav" }, type: ContentPartType.INPUT_AUDIO }]);
  });

  it("goes back to the harness's messages, dropping a tool call that is not whole and a part it does not know", () => {
    const api: ApiChatMessageData[] = [
      { content: [{ text: "t", type: ContentPartType.TEXT }, { type: ContentPartType.INPUT_VIDEO }], role: "user" },
      { content: "x", role: "assistant", tool_calls: [{ function: { arguments: "{}", name: "a" }, id: "1" }, { function: { name: "b" } }] },
      { content: "r", role: "tool", tool_call_id: "1" },
    ];
    const back: Message[] = toHarnessMessages(api);

    expect(back[0]).toEqual({ content: [{ text: "t", type: "text" }], role: "user" });
    expect(back[1]).toEqual({ content: "x", role: "assistant", tool_calls: [{ function: { arguments: "{}", name: "a" }, id: "1", type: "function" }] });
    expect(back[2]).toEqual({ content: "r", role: "tool", tool_call_id: "1" });
  });
});
