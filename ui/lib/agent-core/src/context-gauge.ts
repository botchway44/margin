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
import { type SizeNow, sizeNow } from "./server-size.js";
import type { ApiChatMessageData } from "./types.js";

/** The gauge shows from this share of the window. */
export const GAUGE_FROM = 0.5;
/** With no window known, the gauge still reports the size from this many tokens (it cannot judge a share of an unknown window). */
const UNKNOWN_WINDOW_FROM = 8000;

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

export const thousands = (tokens: number) =>
	(tokens >= 1000
		? `${Math.round(tokens / 100) / 10}k`
		: String(tokens)
	).replace(/\.0k$/, "k");

/** What the gauge says besides the request's own breakdown. */
export interface GaugeContext {
	/** The share of the window where the chat compacts by itself (0.6 to 0.8), or null when that is Off. Undefined: not told. */
	autoFraction?: number | null;
	/** The size with its source; the breakdown's estimate when not given. */
	size?: SizeNow;
}

/** How the size was found, in a few words (C-480): the server's count, or our estimate with its error. */
export function sizeSource(size: SizeNow): string {
	return size.fromServer
		? "the server's count at the last step plus what came after"
		: "estimated, may be off by about 20%";
}

/** The sentence about automatic compaction: where it fires, or that it is off. Empty when the setting was not given. */
export function autoCompactSentence(windowTokens: number, autoFraction: number | null | undefined): string {
	if (autoFraction === undefined) return "";

	if (autoFraction === null)
		return " Automatic compaction is off: only compact_context frees space.";

	return ` Margin compacts by itself at ${thousands(Math.floor(windowTokens * autoFraction))}, so you do not need to.`;
}

/** The gauge line. Null while the request is under half the window; with an unknown window it says so (once the request is big) and never guesses one. */
export function gaugeNote(
	breakdown: RequestBreakdown,
	windowTokens: number | null,
	context: GaugeContext = {},
): string | null {
	const size = context.size ?? { fromServer: false, tokens: breakdown.total };
	const parts =
		`instructions ${thousands(breakdown.instructions)}, chat ${thousands(breakdown.chat)}, tool results ${thousands(breakdown.toolResults)}`;
	const advice = "ask tools for a small part (a line range or a search), not a whole file.";

	if (!windowTokens) {
		if (size.tokens < UNKNOWN_WINDOW_FROM) return null;

		return `[context: about ${thousands(size.tokens)} tokens (${sizeSource(size)}); the window size is not known. ${parts}. Do not assume a window: ${advice}]`;
	}

	if (size.tokens < windowTokens * GAUGE_FROM) return null;

	const percent = Math.round((size.tokens / windowTokens) * 100);

	return (
		`[context ${percent}% (${thousands(size.tokens)} of ${thousands(windowTokens)} tokens; ${sizeSource(size)}): ${parts}.` +
		`${autoCompactSentence(windowTokens, context.autoFraction)} ` +
		`The window is limited: ${advice} ` +
		`compact_context is a last resort: it costs about a minute, so prefer small tool requests.]`
	);
}

/** The messages with the gauge at the end of the newest tool result. The same list when there is nothing to say or nowhere to put it. */
export function withGauge(
	messages: ApiChatMessageData[],
	windowTokens: number | null,
	extraTokens: number,
	autoFraction?: number | null,
): ApiChatMessageData[] {
	const last = messages[messages.length - 1];

	if (
		!last ||
		last.role !== MessageRole.TOOL ||
		typeof last.content !== "string"
	)
		return messages;

	const breakdown = breakdownRequest(messages, extraTokens);
	const note = gaugeNote(breakdown, windowTokens, { autoFraction, size: sizeNow(breakdown.total) });

	if (!note) return messages;

	return [
		...messages.slice(0, -1),
		{ ...last, content: `${last.content}\n\n${note}` },
	];
}
