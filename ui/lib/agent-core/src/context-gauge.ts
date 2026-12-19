/**
 * The context gauge (C-469 W1): a small model works best when it knows how full its window is, so the request tells it.
 *
 * `breakdownRequest` splits the estimated size into what is always there (the leading system messages: instructions, notes, pins), the chat (people
 * and the model's own words, tool calls included) and the tool results. `withGauge` puts one line at the END of the newest tool result once the
 * request passes half the window. The end of the newest message is the only place that does not disturb the server's prompt cache: the next
 * request has a new newest message anyway. Nothing stored changes; the line exists only in the request.
 */
import { estimateApiMessageTokens } from "./context-fit.js";
import { MessageRole } from "./enums.js";
import type { ApiChatMessageData } from "./types.js";

/** The gauge shows from this share of the window. */
export const GAUGE_FROM = 0.5;

export interface RequestBreakdown {
	/** The leading system messages: instructions, notes, pins. */
	instructions: number;
	/** Everything after them except tool results: messages, the model's replies, its tool calls. */
	chat: number;
	/** What tools returned. */
	toolResults: number;
	/** Tool definitions and whatever else the request carries besides these messages (estimated by the caller). */
	extra: number;
	total: number;
}

export function breakdownRequest(
	messages: ApiChatMessageData[],
	extraTokens: number,
): RequestBreakdown {
	let instructions = 0;
	let chat = 0;
	let toolResults = 0;
	let leading = true;

	for (const message of messages) {
		const tokens = estimateApiMessageTokens(message);

		if (leading && message.role === MessageRole.SYSTEM) instructions += tokens;
		else {
			leading = false;

			if (message.role === MessageRole.TOOL) toolResults += tokens;
			else chat += tokens;
		}
	}

	return {
		chat,
		extra: extraTokens,
		instructions,
		toolResults,
		total: instructions + chat + toolResults + extraTokens,
	};
}

const thousands = (tokens: number) =>
	(tokens >= 1000
		? `${Math.round(tokens / 100) / 10}k`
		: String(tokens)
	).replace(/\.0k$/, "k");

/** The one-line gauge, or null while the request is under half the window or the window is unknown. */
export function gaugeNote(
	breakdown: RequestBreakdown,
	windowTokens: number | null,
): string | null {
	if (!windowTokens || breakdown.total < windowTokens * GAUGE_FROM) return null;

	const percent = Math.round((breakdown.total / windowTokens) * 100);

	return (
		`[context ${percent}% (${thousands(breakdown.total)} of ${thousands(windowTokens)} tokens): ` +
		`instructions ${thousands(breakdown.instructions)}, chat ${thousands(breakdown.chat)}, tool results ${thousands(breakdown.toolResults)}. ` +
		`The window is limited: ask tools for a small part (a line range or a search), not a whole file; above about 60% call compact_context.]`
	);
}

/** The messages with the gauge at the end of the newest tool result. The same list when there is nothing to say or nowhere to put it. */
export function withGauge(
	messages: ApiChatMessageData[],
	windowTokens: number | null,
	extraTokens: number,
): ApiChatMessageData[] {
	const last = messages[messages.length - 1];

	if (
		!last ||
		last.role !== MessageRole.TOOL ||
		typeof last.content !== "string"
	)
		return messages;

	const note = gaugeNote(breakdownRequest(messages, extraTokens), windowTokens);

	if (!note) return messages;

	return [
		...messages.slice(0, -1),
		{ ...last, content: `${last.content}\n\n${note}` },
	];
}
