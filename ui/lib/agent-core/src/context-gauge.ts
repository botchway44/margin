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
import { lastRatio, type SizeNow, sizeNow, typicalSummaryMs } from "./server-size.js";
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
	/** The chat the request belongs to: its own server count is the only one used. */
	convId?: string;
}

/** How far the estimate was from the server's count at the last step, in words (computed from that reply, never a fixed margin). */
function estimateError(convId: string): string {
	const ratio = lastRatio(convId);

	if (ratio === null) return "not checked against the server yet";

	const percent = Math.round(Math.abs(ratio - 1) * 100);

	if (percent < 2) return "it matched the server's count at the last step";

	return `the estimate ran ${percent}% ${ratio > 1 ? "low" : "high"} at the last step`;
}

/** How the size was found, in a few words (C-480): the server's count, or our estimate and how far it was off the last time it was checked. */
export function sizeSource(size: SizeNow, convId: string = ''): string {
	return size.fromServer ? "the server's count at the last step plus what came after" : `estimated; ${estimateError(convId)}`;
}

/** What a compaction costs, from the latest measured ones; "not measured yet" before the first. */
export function compactionCost(): string {
	const ms = typicalSummaryMs();

	return ms === null ? "its time is not measured yet" : `lately about ${Math.max(1, Math.round(ms / 1000))} s`;
}

/** The sentence about automatic compaction: where it fires, or that it is off. Empty when the setting was not given. Past the point, it says that it is next. */
export function autoCompactSentence(windowTokens: number, autoFraction: number | null | undefined, usedTokens: number = 0): string {
	if (autoFraction === undefined) return "";

	if (autoFraction === null) return " Automatic compaction is off: only compact_context frees space.";

	const point = Math.floor(windowTokens * autoFraction);

	if (usedTokens >= point) return ` Past the automatic point (${thousands(point)}): Margin compacts at the next step.`;

	return ` Margin compacts by itself at ${thousands(point)}, so you do not need to.`;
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

		return `[context: about ${thousands(size.tokens)} tokens (${sizeSource(size, context.convId ?? '')}); the window size is not known. ${parts}. Do not assume a window: ${advice}]`;
	}

	if (size.tokens < windowTokens * GAUGE_FROM) return null;

	const percent = Math.round((size.tokens / windowTokens) * 100);

	return (
		`[context ${percent}% (${thousands(size.tokens)} of ${thousands(windowTokens)} tokens; ${sizeSource(size, context.convId ?? '')}): ${parts}.` +
		`${autoCompactSentence(windowTokens, context.autoFraction, size.tokens)} ` +
		`The window is limited: ${advice} ` +
		`compact_context is a last resort: it is slow (${compactionCost()}), so prefer small tool requests.]`
	);
}

/** The messages with the gauge at the end of the newest tool result. The same list when there is nothing to say or nowhere to put it. */
export function withGauge(
	messages: ApiChatMessageData[],
	windowTokens: number | null,
	extraTokens: number,
	autoFraction?: number | null,
	convId: string = "",
): ApiChatMessageData[] {
	const last = messages[messages.length - 1];

	if (
		!last ||
		last.role !== MessageRole.TOOL ||
		typeof last.content !== "string"
	)
		return messages;

	const breakdown = breakdownRequest(messages, extraTokens);
	const note = gaugeNote(breakdown, windowTokens, { autoFraction, convId, size: sizeNow(breakdown.total, convId) });

	if (!note) return messages;

	return [
		...messages.slice(0, -1),
		{ ...last, content: `${last.content}\n\n${note}` },
	];
}
