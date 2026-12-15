import { REPLY_STATUS_FALLBACK } from '#lib/constants/index.ts';

/** What a live reply is waiting on, one value per line the status row can say. */
export type ReplyStatusKind = 'loading-model' | 'waiting' | 'reading' | 'scheduled' | 'generating';

export interface ReplyStatusInput {
	/** Router model load line ("Loading weights 40%"), or null when none runs. */
	modelLoadText: string | null;
	/** Whole percent of the prompt read so far, or null before the server reports any. */
	promptPercent: number | null;
	/** The server is already writing the reply. */
	generating: boolean;
	/** The agentic turn this request belongs to (0 or 1 is the first). */
	turn: number;
	/** A scheduled run seen from its chat; the page has no phase signal for it. */
	isScheduledRun: boolean;
}

export interface ReplyStatus {
	kind: ReplyStatusKind;
	/** The line without seconds; empty while tokens stream. */
	words: string;
}

/**
 * The one short line a live reply shows while it waits. A model load beats
 * prompt progress, which beats a scheduled run's fixed line and the plain wait. No ETA: it jumps around.
 * The seconds are added by the row, never by these words.
 */
export function replyStatus(input: ReplyStatusInput): ReplyStatus {
	if (input.modelLoadText) return { kind: 'loading-model', words: input.modelLoadText };

	if (input.promptPercent !== null) {
		const subject = input.turn > 1 ? 'the results' : 'your message';

		return { kind: 'reading', words: `Reading ${subject} ${input.promptPercent}%` };
	}

	if (input.isScheduledRun) return { kind: 'scheduled', words: 'Working on it...' };

	if (input.generating) return { kind: 'generating', words: '' };

	return { kind: 'waiting', words: REPLY_STATUS_FALLBACK };
}
