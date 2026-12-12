/**
 * Times one request to the chat model as the person feels it: from the request leaving the page to the first thinking token (if the model
 * thinks first), to the FIRST VISIBLE WORD, and to the end. Reports times and counts only, never any text, to the store (Model activity).
 */
import type { ChatMessageTimings } from '#lib/types/chat.d.ts';

export type WaitKind = 'compaction' | 'continue' | 'other' | 'send' | 'tool-step';

export interface WaitReport {
	firstWordMs: number;
	kind: WaitKind;
	/** the prompt tokens the model had to read this time (what it already had cached is not counted) */
	newTokens: number;
	/** milliseconds to the first hidden thinking token; absent when the model did not think first */
	reasoningMs?: number;
	totalMs: number;
	written: number;
}

export interface WaitProbe {
	/** the request finished: reports once, and only if a visible word was shown */
	done: (timings: Pick<ChatMessageTimings, 'predicted_n' | 'prompt_n'> | undefined) => void;
	reasoning: () => void;
	word: () => void;
}

export function createWaitProbe(kind: WaitKind, now: () => number, report: (r: WaitReport) => void): WaitProbe {
	const start = now();
	let reasoningAt: number | null = null;
	let wordAt: number | null = null;
	let sent = false;

	return {
		done: (timings) => {
			if (sent || wordAt === null) return;

			sent = true;
			report({
				firstWordMs: wordAt - start,
				kind,
				newTokens: timings?.prompt_n ?? 0,
				...(reasoningAt === null ? {} : { reasoningMs: reasoningAt - start }),
				totalMs: now() - start,
				written: timings?.predicted_n ?? 0
			});
		},
		reasoning: () => {
			reasoningAt ??= now();
		},
		word: () => {
			wordAt ??= now();
		}
	};
}
