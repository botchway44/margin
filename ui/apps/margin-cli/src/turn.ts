// What the store's pin rules and the notebook are sent after a reply (utils/pin-auto.ts turnMessages, utils/notebook-tool.ts toNotebookMessages).
import { MessageRole, toNotebookMessages, type CoreMessage } from "@margin/agent-core";
import type { JsonValue } from "./json.js";
import { parseJson } from "./json.js";
import type { ObserveMessage } from "./store-client.js";

/** One message's text is cut here before it is sent; at most this many messages of one turn go (the person's and the newest). */
export const OBSERVE_CONTENT_MAX = 3000;
export const OBSERVE_MESSAGES_MAX = 60;

/** The latest turn: the last real user message and everything after it, each message clipped. */
export function turnMessages(messages: readonly CoreMessage[]): ObserveMessage[] {
  let last = -1;

  messages.forEach((m, i) => {
    if (m.role === MessageRole.USER && m.isSynthetic !== true) last = i;
  });

  if (last < 0) return [];

  const turn = messages.slice(last);
  const first = turn[0];
  const kept = turn.length <= OBSERVE_MESSAGES_MAX || !first ? turn : [first, ...turn.slice(-(OBSERVE_MESSAGES_MAX - 1))];

  return kept
    .filter((m) => m.role === MessageRole.USER || m.role === MessageRole.ASSISTANT || m.role === MessageRole.TOOL)
    .map((m) => ({
      content: (m.content ?? "").slice(0, OBSERVE_CONTENT_MAX),
      id: m.id,
      role: m.role,
      timestamp: m.timestamp ?? 0,
      ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
      ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}),
    }));
}

/** The last 200 messages, as the notebook keeps them (the store skips the ones it has). */
export function notebookPayload(messages: CoreMessage[]): JsonValue[] {
  const value = parseJson(JSON.stringify(toNotebookMessages(messages).slice(-200)));

  return Array.isArray(value) ? value : [];
}
