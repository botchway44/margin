/**
 * A last line of defence against "request exceeds the available context size".
 *
 * Compaction (a summary) runs before a message is sent, but inside one tool loop the context keeps
 * growing: every file the model reads is added. This runs on every request as it is built and, if
 * the request would not fit, shrinks it without calling a model:
 *   1. the oldest tool results (not the newest two) are replaced by a one-line note, ONCE AND DEEP:
 *      down to TRIM_TARGET (70%) of the limit, not just under it, and
 *   2. if that is not enough, the biggest remaining tool result is cut down (head kept).
 * Why deep and sticky: the model (Qwen4) is a hybrid that cannot rewind to any position, only to a
 * saved checkpoint, so changing an old message makes it re-read most of the chat (17k tokens, 19 s
 * measured). Trimming a little at a time near the limit did that on every request. So a result that
 * was stubbed stays stubbed in every later request of the run (`stubbedBefore`), the next several
 * requests keep the same prefix (cache hit), and the next re-read happens only when the limit is
 * passed again. docs/plans/gpu-offload.md, PR 3.
 * Nothing is removed from the stored chat, only from this request. A request that already fits (and has
 * nothing remembered to stub) is returned untouched (same array).
 */
import { COMPACTION } from './constants/compaction.js';
import { MessageRole } from './enums.js';
import type { ApiChatMessageData } from './types.js';
import { fingerprint } from './text-fingerprint.js';
import { tokenScale } from './token-scale.js';

/** Trim down to this share of the limit, so the next several requests fit without trimming again. */
export const TRIM_TARGET = 0.7;
const MIN_STUBBABLE_CHARS = 300;
const KEEP_NEWEST_TOOL_RESULTS = 2;
const MIN_KEPT_CHARS = 1500;

export const REMOVED_NOTE = (chars: number, what?: string) =>
	`[This tool result was removed to fit the context window (${what ? `${what}, ` : ''}it had ${chars} characters). Call the tool again if you still need it.]`;
export const CUT_NOTE = (kept: number, total: number) =>
	`\n[Cut to fit the context window: first ${kept} of ${total} characters shown. Ask for a smaller part (a line range or a search).]`;

/** What a removed tool result was, so the model knows what to ask for again: the call that made it, `read_file {"path":"a.ts"}` (arguments cut at 80 characters). */
function callLabel(messages: ApiChatMessageData[], toolCallId: string | undefined): string | undefined {
	if (!toolCallId) return undefined;

	for (const message of messages) {
		const call = message.tool_calls?.find((c) => c.id === toolCallId);

		if (!call?.function?.name) continue;

		const args = (call.function.arguments ?? '').replace(/\s+/g, ' ').trim();

		return args && args !== '{}'
			? `${call.function.name} ${args.length > 80 ? `${args.slice(0, 80)}...` : args}`
			: call.function.name;
	}

	return undefined;
}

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

// Tool results already stubbed, so later requests stub them again and the prefix the model cached stays the same.
// Keyed by tool call id + length + first characters, so another chat that reuses an id is not touched. Bounded.
const stubbedBefore = new Set<string>();
const MAX_REMEMBERED = 2000;
const memoryKey = (m: ApiChatMessageData, text: string) => `${m.tool_call_id ?? ''}|${text.length}|${fingerprint(text.slice(0, 64))}`;

/** The keys of the tool results in THESE messages that are stubbed now: what a chat saves, so a reload stubs the same ones. Only this list's own results, never another chat's. */
export function stubbedKeysIn(messages: ApiChatMessageData[]): string[] {
	return messages.flatMap((m) => {
		if (m.role !== MessageRole.TOOL || typeof m.content !== 'string' || !m.tool_call_id) return [];

		const key = memoryKey(m, m.content);

		return stubbedBefore.has(key) ? [key] : [];
	});
}

/** Puts back keys a chat saved (see stubbedKeysIn): its tool results are stubbed again, as before. */
export function rememberStubs(keys: readonly string[]): void {
	for (const key of keys) {
		if (stubbedBefore.size >= MAX_REMEMBERED) break;

		stubbedBefore.add(key);
	}
}

export function resetTrimMemory(): void {
	stubbedBefore.clear();
}

/** The request, shrunk to at most `limitTokens` (estimated) if it can be; otherwise as small as it gets. */
export function fitToContext(
	messages: ApiChatMessageData[],
	limitTokens: number
): ApiChatMessageData[] {
	let total = estimateRequestTokens(messages);
	const out = [...messages];
	const tools = toolResultIndexes(out);
	const replace = (i: number, content: string) => {
		const before = estimateApiMessageTokens(out[i]);

		out[i] = { ...out[i], content };
		total += estimateApiMessageTokens(out[i]) - before;
	};
	const stub = (i: number) => {
		const text = out[i].content as string;

		if (out[i].tool_call_id) {
			if (stubbedBefore.size >= MAX_REMEMBERED) stubbedBefore.clear();

			stubbedBefore.add(memoryKey(out[i], text));
		}

		replace(i, REMOVED_NOTE(text.length, callLabel(out, out[i].tool_call_id)));
	};
	let changed = false;

	// 0. What was stubbed before stays stubbed, so the prefix is the one the model already read.
	for (const i of tools) {
		const text = out[i].content as string;

		if (out[i].tool_call_id && stubbedBefore.has(memoryKey(out[i], text))) {
			replace(i, REMOVED_NOTE(text.length, callLabel(out, out[i].tool_call_id)));
			changed = true;
		}
	}

	if (total <= limitTokens) return changed ? out : messages;

	const target = Math.floor(limitTokens * TRIM_TARGET);

	// 1. Oldest results first, keeping the newest ones the model is working with, down to the target.
	for (const i of tools.slice(0, Math.max(0, tools.length - KEEP_NEWEST_TOOL_RESULTS))) {
		if (total <= target) break;

		const text = out[i].content as string;

		if (text.length >= MIN_STUBBABLE_CHARS) stub(i);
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
