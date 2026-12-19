/**
 * A reply cut by the window (C-468).
 *
 * When prompt and reply together fill the window, the server ends the reply with finish_reason `length`, in the middle of the answer or of the thinking.
 * The run used to take that for a finished answer. Now the loop (the harness's `onCutReply`) keeps the cut text as written, compacts the run and makes ONE
 * more call that tells the model what happened (at most one per run: a second cut ends the run as before). Both the app and margin-cli build the hook here.
 *
 * A `length` can also be the person's own max_tokens limit. The two are told apart by size: the window was the cause only when the prompt (processed plus
 * cached tokens) and the reply together reached WINDOW_FULL of the window. A cut that left room, or any cut when the window or the counts are unknown,
 * is NOT continued (the reply is as long as the person allowed, or we cannot tell).
 */
export const CUT_NOTE =
	'Your last reply was cut off because the context window was full. The earlier part of this task has been summarized to make room. Continue the same reply from exactly where it stopped: do not start over and do not repeat what you already wrote.';

/** Prompt plus reply at or above this share of the window means the window ended the reply (the server stops a little short of the exact size). */
export const WINDOW_FULL = 0.97;

/** The counts the server reports for a reply. */
export interface ReplyCounts {
	prompt_n?: number;
	cache_n?: number;
	predicted_n?: number;
}

/** True when the reply's counts show the window, not a max_tokens limit, ended it. Unknown window or no counts: false. */
export function cutByWindow(timings: ReplyCounts | undefined, windowTokens: number | null): boolean {
	if (!windowTokens || !timings) return false;

	const used = (timings.prompt_n ?? 0) + (timings.cache_n ?? 0) + (timings.predicted_n ?? 0);

	return used >= windowTokens * WINDOW_FULL;
}

export interface CutContinuationDeps {
	/** The model's window in tokens (null: unknown, so no cut is continued). */
	windowTokens: () => number | null;
	/** Asks the run's compactor to summarize before the next call (MidRunCompactor.requestCompaction): the same path as compact_context, whatever auto-compact says. */
	compact: () => void;
}

/** The harness's `onCutReply` hook: the note for a reply the window cut (after asking for the compaction), null for any other cut. */
export function cutContinuation(deps: CutContinuationDeps): (cut: { timings?: ReplyCounts }) => string | null {
	return (cut) => {
		if (!cutByWindow(cut.timings, deps.windowTokens())) return null;

		deps.compact();

		return CUT_NOTE;
	};
}
