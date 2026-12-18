// The app's request messages (ApiChatMessageData) and the harness's (Message) are two spellings of the OpenAI shape. The app casts between them;
// this converts field by field, so a part it does not know is left out and not passed through blind.
import { ContentPartType, FileTypeAudio, type ApiChatMessageContentPart, type ApiChatMessageData, type AudioInputFormat } from "@margin/agent-core";
import type { ContentPart, Message, ToolCall } from "@ggml-org/llama-harness";

function audioFormat(format: string): AudioInputFormat | null {
  return format === FileTypeAudio.WAV ? FileTypeAudio.WAV : format === FileTypeAudio.MP3 ? FileTypeAudio.MP3 : null;
}

function toApiPart(part: ContentPart): ApiChatMessageContentPart[] {
  if (part.type === "text") return [{ text: part.text, type: ContentPartType.TEXT }];

  if (part.type === "image_url") return [{ image_url: { url: part.image_url.url }, type: ContentPartType.IMAGE_URL }];

  const format = audioFormat(part.input_audio.format);

  return format ? [{ input_audio: { data: part.input_audio.data, format }, type: ContentPartType.INPUT_AUDIO }] : [];
}

function toApiContent(content: string | ContentPart[]): string | ApiChatMessageContentPart[] {
  return typeof content === "string" ? content : content.flatMap(toApiPart);
}

/**
 * The harness's messages as the request builder reads them. An assistant message that only made tool calls has NO `content` in the harness (and so in
 * the app's request: JSON leaves it out). ApiChatMessageData types `content` as required, so the field is taken off after the message is made;
 * the core reads it as `message.content ?? ...` everywhere it matters.
 */
export function toApiMessages(messages: readonly Message[]): ApiChatMessageData[] {
  return messages.map((m): ApiChatMessageData => {
    if (m.role === "tool") return { content: toApiContent(m.content), role: m.role, tool_call_id: m.tool_call_id };

    if (m.role !== "assistant") return { content: toApiContent(m.content), role: m.role };

    const made: ApiChatMessageData = {
      content: "",
      role: m.role,
      ...(m.reasoning_content ? { reasoning_content: m.reasoning_content } : {}),
      ...(m.tool_calls ? { tool_calls: m.tool_calls.map((c) => ({ function: { arguments: c.function.arguments, name: c.function.name }, id: c.id, type: c.type })) } : {}),
    };

    if (m.content === undefined) Reflect.deleteProperty(made, "content");
    else made.content = toApiContent(m.content);

    return made;
  });
}

function toPart(part: ApiChatMessageContentPart): ContentPart[] {
  if (part.type === ContentPartType.TEXT && part.text !== undefined) return [{ text: part.text, type: "text" }];

  if (part.type === ContentPartType.IMAGE_URL && part.image_url) return [{ image_url: { url: part.image_url.url }, type: "image_url" }];

  if (part.type === ContentPartType.INPUT_AUDIO && part.input_audio) return [{ input_audio: { data: part.input_audio.data, format: part.input_audio.format }, type: "input_audio" }];

  return [];
}

function toContent(content: string | ApiChatMessageContentPart[] | undefined): string | ContentPart[] | undefined {
  return typeof content === "string" || content === undefined ? content : content.flatMap(toPart);
}

function toCalls(calls: ApiChatMessageData["tool_calls"]): ToolCall[] {
  return (calls ?? []).flatMap((c): ToolCall[] => (c.id && c.function?.name !== undefined ? [{ function: { arguments: c.function.arguments ?? "", name: c.function.name }, id: c.id, type: "function" }] : []));
}

/** The request builder's messages as the harness runs on them. */
export function toHarnessMessages(messages: readonly ApiChatMessageData[]): Message[] {
  return messages.map((m): Message => {
    const content = toContent(m.content);

    if (m.role === "tool") return { content: content ?? "", role: "tool", tool_call_id: m.tool_call_id ?? "" };

    if (m.role === "assistant") {
      const calls = toCalls(m.tool_calls);

      return { content, role: "assistant", ...(m.reasoning_content ? { reasoning_content: m.reasoning_content } : {}), ...(calls.length ? { tool_calls: calls } : {}) };
    }

    return { content: content ?? "", role: m.role };
  });
}
