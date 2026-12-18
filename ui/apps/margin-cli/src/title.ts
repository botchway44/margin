// A chat's name without a model: the app titles a new chat from its first message (stores/conversations applyTitleFromContent, utils/text.ts
// generateConversationTitle). With the setting at its default ("use the first non-empty line") that is the first non-empty line, else the whole text.
// @-mention links, which the CLI has none of, are not unwrapped.
import type { JsonObject } from "./json.js";

export function chatTitle(content: string, settings: JsonObject): string {
  const stripped = content;

  if (settings.titleGenerationUseFirstLine === false) return stripped.trim();

  const firstLine = stripped.split("\n").find((line) => line.trim().length > 0);

  return firstLine ? firstLine.trim() : stripped.trim();
}
