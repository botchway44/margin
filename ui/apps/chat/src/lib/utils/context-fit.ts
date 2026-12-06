/**
 * A last line of defence against "request exceeds the available context size".
 *
 * Compaction (a summary) runs before a message is sent, but inside one tool loop the context keeps
 * growing: every file the model reads is added. This runs on every request as it is built and, if
 * the request would not fit, shrinks it without calling a model:
 *   1. the oldest tool results (not the newest two) are replaced by a one-line note,
 *   2. if that is not enough, the biggest remaining tool result is cut down (head kept).
 * Nothing is removed from the stored chat, only from this request. A request that already fits is
 * returned untouched (same array), so the cache prefix stays identical from one request to the next.
 */
import { COMPACTION } from '#lib/constants/index.ts';
import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { tokenScale } from './token-scale';

const MIN_STUBBABLE_CHARS = 300;
const KEEP_NEWEST_TOOL_RESULTS = 2;
const MIN_KEPT_CHARS = 1500;

export const REMOVED_NOTE = (chars: number) =>
	`[This tool result was removed to fit the context window (it had ${chars} characters). Call the tool again if you still need it.]`;
export const CUT_NOTE = (kept: number, total: number) =>
	`\n[Cut to fit the context window: first ${kept} of ${total} characters shown. Ask for a smaller part (a line range or a search).]`;

/** Rough token size of one request message (3.5 characters per token, a fixed size per picture). */
export function estimateApiMessageTokens(message: ApiChatMessageData): number {
	let chars = 0;
	let images = 0;

	if (typeof message.content === 'string') chars += message.content.length;
	else
		for (const part of message.content ?? []) {
			if (typeof part.text === 'string') chars += part.text.length;
			else images += 1;
		}

	chars += (message.reasoning_content ?? '').length;
	for (const call of message.tool_calls ?? []) {
		chars += (call.function?.name ?? '').length + (call.function?.arguments ?? '').length;
	}

	return Math.ceil((chars / COMPACTION.CHARS_PER_TOKEN) * tokenScale()) + images * COMPACTION.TOKENS_PER_IMAGE;
}

export function estimateRequestTokens(messages: ApiChatMessageData[]): number {
	return messages.reduce((sum, m) => sum + estimateApiMessageTokens(m), 0);
}

function toolResultIndexes(messages: ApiChatMessageData[]): number[] {
	const found: number[] = [];

	messages.forEach((m, i) => {
		if (m.role === MessageRole.TOOL && typeof m.content === 'string') found.push(i);
	});

	return found;
}

/** The request, shrunk to at most `limitTokens` (estimated) if it can be; otherwise as small as it gets. */
export function fitToContext(
	messages: ApiChatMessageData[],
	limitTokens: number
): ApiChatMessageData[] {
	let total = estimateRequestTokens(messages);

	if (total <= limitTokens) return messages;

	const out = [...messages];
	const tools = toolResultIndexes(out);
	const replace = (i: number, content: string) => {
		const before = estimateApiMessageTokens(out[i]);

		out[i] = { ...out[i], content };
		total += estimateApiMessageTokens(out[i]) - before;
	};

	// 1. Oldest results first, keeping the newest ones the model is working with.
	for (const i of tools.slice(0, Math.max(0, tools.length - KEEP_NEWEST_TOOL_RESULTS))) {
		if (total <= limitTokens) break;

		const text = out[i].content as string;

		if (text.length >= MIN_STUBBABLE_CHARS) replace(i, REMOVED_NOTE(text.length));
	}

	// 2. Still too big: cut the biggest tool result that is left.
	while (total > limitTokens) {
		let biggest = -1;
		let biggestChars = MIN_KEPT_CHARS;

		for (const i of tools) {
			const text = out[i].content as string;

			if (text.length > biggestChars) {
				biggest = i;
				biggestChars = text.length;
			}
		}

		if (biggest === -1) break;

		const text = out[biggest].content as string;
		const excess = Math.ceil(((total - limitTokens) * COMPACTION.CHARS_PER_TOKEN) / tokenScale());
		const kept = Math.max(MIN_KEPT_CHARS / 2, text.length - excess - 200);

		replace(biggest, text.slice(0, kept) + CUT_NOTE(Math.floor(kept), text.length));
		// A result cut once is not cut again to nothing: it now carries the note and is small.
		if (kept <= MIN_KEPT_CHARS / 2) tools.splice(tools.indexOf(biggest), 1);
	}

	return out;
}

const SUMMARY_HEAD_CHARS = 1000;
const SUMMARY_TAIL_CHARS = 500;
export const MIDDLE_NOTE = (removed: number) =>
	`\n[... ${removed} characters from the middle of this message were left out so the conversation fits the summarizer ...]\n`;

/**
 * The messages for a summary request when the conversation to summarize does not fit the window
 * (a chat that already overflowed, or a model that counts more tokens than we estimate).
 * Tool results are shrunk first (see fitToContext); then the longest older messages keep only
 * their beginning and end. The newest two messages and the system message are never cut. The
 * summary then misses some detail of those long messages, which beats having no summary at all.
 */
export function fitForSummary(
	messages: ApiChatMessageData[],
	limitTokens: number
): ApiChatMessageData[] {
	let out = fitToContext(messages, limitTokens);
	let total = estimateRequestTokens(out);

	if (total <= limitTokens) return out;

	out = [...out];
	const cuttable = out
		.map((m, i) => ({ i, m }))
		.filter(
			({ i, m }) =>
				m.role !== MessageRole.SYSTEM && i < out.length - 2 && typeof m.content === 'string'
		)
		.sort((a, b) => (b.m.content as string).length - (a.m.content as string).length);

	for (const { i, m } of cuttable) {
		if (total <= limitTokens) break;

		const text = m.content as string;

		if (text.length <= SUMMARY_HEAD_CHARS + SUMMARY_TAIL_CHARS + 200) break; // the rest are short

		const removed = text.length - SUMMARY_HEAD_CHARS - SUMMARY_TAIL_CHARS;
		const before = estimateApiMessageTokens(m);

		out[i] = {
			...m,
			content:
				text.slice(0, SUMMARY_HEAD_CHARS) + MIDDLE_NOTE(removed) + text.slice(-SUMMARY_TAIL_CHARS)
		};
		total += estimateApiMessageTokens(out[i]) - before;
	}

	return out;
}
