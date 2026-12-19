/**
 * Summaries of a history bigger than the summary model's window (C-468 slice D).
 *
 * `fitForSummary` cuts the middle out of long messages so one request fits. That loses detail and, when the
 * history is several windows long, still does not fit. `reduceForSummary` is the step before it: when the
 * messages do not fit `limitTokens`, it splits them at message boundaries into chunks that each fit, has each
 * chunk summarized with the same prompt, and returns the chunk summaries (in order) as messages. It repeats
 * on those summaries while they still do not fit, at most MAX_ROUNDS times. The caller then makes its usual
 * single summary call on the result, so that call is the merge of the chunk summaries.
 *
 * Messages that already fit come back as the SAME array and no call is made: today's one-call path is
 * unchanged. If any chunk call throws, the error goes up to the caller untouched (no partial summary).
 */
import { COMPACTION } from './constants/compaction.js';
import { estimateApiMessageTokens, estimateRequestTokens, fitForSummary } from './context-fit.js';
import { MessageRole } from './enums.js';
import { tokenScale } from './token-scale.js';
import type { ApiChatMessageData } from './types.js';

/** Rounds of chunk summaries before giving up on shrinking (each round shrinks by a large factor, so 3 reach about 100 windows). */
export const MAX_SUMMARY_ROUNDS = 3;

/** Writes the summary of one chunk of messages (the caller adds the prompt and sends it). */
export type SummarizeChunk = (messages: ApiChatMessageData[]) => Promise<string>;

export const CHUNK_SUMMARY_LABEL = (part: number, parts: number) =>
	`[Summary of part ${part} of ${parts} of the earlier conversation, in order]\n\n`;

/** A tool-calling assistant message and the tool results after it stay together: a chunk that starts with an orphan result is rejected by most servers. */
function units(messages: ApiChatMessageData[]): ApiChatMessageData[][] {
	const out: ApiChatMessageData[][] = [];

	for (const message of messages) {
		const last = out[out.length - 1];

		if (message.role === MessageRole.TOOL && last) last.push(message);
		else out.push([message]);
	}

	return out;
}

/** Splits at message boundaries into runs of at most `budgetTokens` (estimated). A single message over the budget is a chunk of its own. Order is kept. */
export function splitForSummary(messages: ApiChatMessageData[], budgetTokens: number): ApiChatMessageData[][] {
	const chunks: ApiChatMessageData[][] = [];
	let current: ApiChatMessageData[] = [];
	let size = 0;

	for (const unit of units(messages)) {
		const tokens = estimateRequestTokens(unit);

		if (current.length > 0 && size + tokens > budgetTokens) {
			chunks.push(current);
			current = [];
			size = 0;
		}

		current.push(...unit);
		size += tokens;
	}

	if (current.length > 0) chunks.push(current);

	return chunks;
}

function promptTokens(prompt: string): number {
	return Math.ceil((prompt.length / COMPACTION.CHARS_PER_TOKEN) * tokenScale());
}

/** The messages to give the one final summary call: the input itself when it fits, otherwise the in-order summaries of its chunks. */
export async function reduceForSummary(
	messages: ApiChatMessageData[],
	limitTokens: number,
	prompt: string,
	summarizeChunk: SummarizeChunk
): Promise<ApiChatMessageData[]> {
	if (estimateRequestTokens(messages) <= limitTokens) return messages;

	// The leading system messages (notes, rules) go with every chunk and with the final call, unless they
	// would take half the window: then they are summarized with the rest.
	let lead = 0;

	while (lead < messages.length && messages[lead].role === MessageRole.SYSTEM) lead++;

	const system = estimateRequestTokens(messages.slice(0, lead)) * 2 <= limitTokens ? messages.slice(0, lead) : [];
	const body = messages.slice(system.length);
	// the limit already leaves the window's headroom; the instruction and the system messages still come off each chunk.
	// The budget has a floor of a quarter of the window: when the leading system messages take almost half of it,
	// an unfloored budget gets tiny and every message becomes its own call (about 4x the ideal calls worst case).
	const budget = Math.max(Math.floor(limitTokens * 0.25), limitTokens - promptTokens(prompt) - estimateRequestTokens(system));
	let current = body;

	for (let round = 0; round < MAX_SUMMARY_ROUNDS; round++) {
		const before = estimateRequestTokens(current);

		if (before + estimateRequestTokens(system) <= limitTokens) return [...system, ...current];

		const chunks = splitForSummary(current, budget);

		if (chunks.length < 2) return [...system, ...current]; // one indivisible message: fitForSummary cuts it, as before

		const summaries: ApiChatMessageData[] = [];

		for (const [index, chunk] of chunks.entries()) {
			// a chunk that is one huge message is cut to fit (the same last resort as a single call)
			const text = await summarizeChunk(fitForSummary([...system, ...chunk], limitTokens));

			// an empty summary would silently drop that part of the history; the caller treats a throw as a failed compaction
			if (!text || text.trim().length === 0) throw new Error(`The summary of part ${index + 1} was empty`);

			summaries.push({ content: CHUNK_SUMMARY_LABEL(index + 1, chunks.length) + text, role: MessageRole.USER });
		}

		current = summaries;

		if (summaries.reduce((sum, m) => sum + estimateApiMessageTokens(m), 0) >= before) return [...system, ...current]; // no shrink: stop
	}

	return [...system, ...current];
}
