/* A stored message as the request carries it, for messages with no attachments (a chat of plain text and tool results). Pictures, files and audio are
   the app's own work (it reads and resizes them); it calls this for every message that has none. */

import { MessageRole } from '../enums.js';
import type { ApiChatCompletionToolCall, ApiChatMessageData, CoreMessage } from '../types.js';

/** The fields of a stored message this reads. */
export type StoredText = Pick<CoreMessage, 'content' | 'role'> &
	Partial<Pick<CoreMessage, 'pinDelta' | 'reasoningContent' | 'toolCallId' | 'toolCalls'>>;

/**
 * A pin change since the held pins block rides on the tail of the user message it was made before (saved with it, so every later request
 * renders the same bytes). Only a user message carries one; the shown text (`content`) is never changed.
 */
export function withPinDelta<T extends StoredText>(message: T): T {
	if (message.role !== MessageRole.USER || !message.pinDelta) return message;

	return { ...message, content: `${message.content}\n\n${message.pinDelta}`, pinDelta: undefined };
}

/** The tool calls a stored assistant message carries (its `toolCalls` text), or undefined when there are none or the text cannot be read. */
export function storedToolCalls(text: string | undefined): ApiChatCompletionToolCall[] | undefined {
	if (!text) return undefined;

	try {
		const parsed: ApiChatCompletionToolCall[] = JSON.parse(text);

		return parsed;
	} catch {
		// malformed tool calls are ignored
		return undefined;
	}
}

/** The request's message for a stored one with no attachments. */
export function storedTextToApi(stored: StoredText): ApiChatMessageData {
	const message = withPinDelta(stored);

	// a tool result
	if (message.role === MessageRole.TOOL && message.toolCallId) {
		return { content: message.content, role: MessageRole.TOOL, tool_call_id: message.toolCallId };
	}

	const toolCalls = storedToolCalls(message.toolCalls);
	const result: ApiChatMessageData = { content: message.content, role: message.role };

	if (message.reasoningContent) result.reasoning_content = message.reasoningContent;

	if (toolCalls && toolCalls.length > 0) result.tool_calls = toolCalls;

	return result;
}
