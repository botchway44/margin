// The app's request messages (ApiChatMessageData) and the harness's (Message) are two spellings of the OpenAI shape. The app casts between them;
// this converts field by field, so a part it does not know is left out and not passed through blind.
import { ContentPartType, type ApiChatMessageContentPart, type ApiChatMessageData, type AudioInputFormat, FileTypeAudio } from "@margin/agent-core";
import type { ContentPart, Message } from "@ggml-org/llama-harness";

function audioFormat(format: string): AudioInputFormat | null {
  return format === FileTypeAudio.WAV ? FileTypeAudio.WAV : format === FileTypeAudio.MP3 ? FileTypeAudio.MP3 : null;
}

function toApiPart(part: ContentPart): ApiChatMessageContentPart[] {
  if (part.type === "text") return [{ text: part.text, type: ContentPartType.TEXT }];

  if (part.type === "image_url") return [{ image_url: { url: part.image_url.url }, type: ContentPartType.IMAGE_URL }];

  const format = audioFormat(part.input_audio.format);

  return format ? [{ input_audio: { data: part.input_audio.data, format }, type: ContentPartType.INPUT_AUDIO }] : [];
}

function toApiContent(content: string | ContentPart[] | undefined): string | ApiChatMessageContentPart[] {
  return typeof content === "string" || content === undefined ? (content ?? "") : content.flatMap(toApiPart);
}

export function toApiMessages(messages: readonly Message[]): ApiChatMessageData[] {
  return messages.map((m): ApiChatMessageData => {
    if (m.role === "tool") return { content: toApiContent(m.content), role: m.role, tool_call_id: m.tool_call_id };

    if (m.role !== "assistant") return { content: toApiContent(m.content), role: m.role };

    return {
      content: toApiContent(m.content),
      role: m.role,
      ...(m.reasoning_content ? { reasoning_content: m.reasoning_content } : {}),
      ...(m.tool_calls ? { tool_calls: m.tool_calls.map((c) => ({ function: { arguments: c.function.arguments, name: c.function.name }, id: c.id, type: c.type })) } : {}),
    };
  });
}
