/**
 * The server refuses a chat request whose last messages are two or more assistant messages
 * ("Cannot have 2 or more assistant messages at the end of the list"). A finished answer followed by an
 * empty placeholder for a turn that never ran (a run that was stopped, steered, or cut short) gives exactly
 * that shape, and the background warm-up request that follows every turn builds its messages from the
 * branch, so it can hit it too.
 *
 * Repaired in the request only, never in the stored chat:
 *   - an empty assistant message at the end (no text, no tool calls) is dropped;
 *   - two assistant messages with text at the end become one (their texts joined).
 * The server also refuses a request whose LAST message is an assistant message with tool calls ("Cannot
 * continue an assistant message that contains tool calls"): it takes a trailing assistant message as
 * text to continue, and tool calls cannot be continued. That is a run that stopped right after the model
 * asked for a tool (a denied or never-run call, a stop, a loop guard), and the warm-up that follows
 * every turn hit it. The call has no result to wait for, so it is dropped from the request.
 *   - a last assistant message with tool calls (no results after it) is dropped.
 * An assistant message with tool calls that has its results after it is never merged or dropped.
 */
import { MessageRole } from './enums.js';
import type { ApiChatMessageData } from './types.js';

function isEmptyAssistant(m: ApiChatMessageData): boolean {
	const text = typeof m.content === 'string' ? m.content.trim() : m.content?.length ? 'x' : '';

	return m.role === MessageRole.ASSISTANT && !text && !m.tool_calls?.length && !m.reasoning_content?.trim();
}

function isUnansweredToolCall(m: ApiChatMessageData): boolean {
	return m.role === MessageRole.ASSISTANT && Boolean(m.tool_calls?.length);
}

function plainAssistant(m: ApiChatMessageData | undefined): m is ApiChatMessageData {
	return m?.role === MessageRole.ASSISTANT && !m.tool_calls?.length && typeof m.content === 'string';
}

export function repairTrailingAssistants(messages: ApiChatMessageData[]): ApiChatMessageData[] {
	const out = [...messages];
	let changed = false;

	while (out.length > 1 && (isEmptyAssistant(out[out.length - 1]) || isUnansweredToolCall(out[out.length - 1]))) {
		out.pop();
		changed = true;
	}

	while (out.length > 1) {
		const last = out[out.length - 1];
		const before = out[out.length - 2];

		if (!plainAssistant(last) || !plainAssistant(before)) break;
		if (typeof before.content !== 'string' || typeof last.content !== 'string') break;

		out.pop();

		out[out.length - 1] = {
			...before,
			content: `${before.content}\n\n${last.content}`.trim(),
			reasoning_content: [before.reasoning_content, last.reasoning_content].filter(Boolean).join('\n\n') || undefined
		};
		changed = true;
	}

	return changed ? out : messages;
}

/** The roles at the end of a message list that the server would see, as short labels (for the log). */
export function endsWithTwoAssistants(messages: ApiChatMessageData[]): boolean {
	const n = messages.length;

	return n >= 2 && messages[n - 1].role === MessageRole.ASSISTANT && messages[n - 2].role === MessageRole.ASSISTANT;
}
