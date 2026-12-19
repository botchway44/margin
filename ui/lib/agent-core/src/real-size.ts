/**
 * The server's real prompt size of the last reply, for the mid-run trigger (C-468).
 *
 * Every reply reports how many tokens the request really had (timings: `prompt_n` processed plus `cache_n` reused). The estimate is only a guess
 * (characters / 3.5, times a learned scale), so the trigger prefers: that real size + an estimate of only what was added after that request.
 *
 * The rules that keep a stale number from doing harm:
 *   - one real size describes ONE request: `mark` (called as a request is prepared) replaces whatever was held, so a size is read once, by the very
 *     next check, and a compaction (which changes the request) never meets the number from before it;
 *   - a request forced smaller by an overflow retry is not kept: it was trimmed in ways the list does not show;
 *   - the number is used only while the list still starts with the one it measured: it must not be shorter, and the summary in force must be the same.
 */
import { estimateRequestTokens } from './context-fit.js';
import type { ApiChatMessageData, CoreTimings } from './types.js';

interface Entry {
	/** how many messages the run's own list had when the request was prepared */
	length: number;
	/** where the summary in force ended (undefined: none) */
	replacedUpTo: number | undefined;
	real: number | undefined;
	/** false for a request an overflow retry shrank */
	keep: boolean;
}

export function realPromptTokens(timings: CoreTimings | undefined): number {
	const real = (timings?.prompt_n ?? 0) + (timings?.cache_n ?? 0);

	return real > 0 ? real : 0;
}

export class RealSize {
	private entries = new Map<string, Entry>();

	/** A request is prepared from `messages`: it is the one the next reply will measure. Drops the number held before. */
	mark(convId: string, messages: ApiChatMessageData[], replacedUpTo: number | undefined, keep: boolean): void {
		this.entries.set(convId, { keep, length: messages.length, real: undefined, replacedUpTo });
	}

	/** The reply to the marked request: the server's own count. A reply without counts changes nothing. */
	observe(convId: string, timings: CoreTimings | undefined): void {
		const entry = this.entries.get(convId);
		const real = realPromptTokens(timings);

		if (entry && entry.keep && real > 0) entry.real = real;
	}

	/** The real size of the marked request plus the estimate of the messages added after it; null when there is no valid real size. */
	size(convId: string, messages: ApiChatMessageData[], replacedUpTo: number | undefined): number | null {
		const entry = this.entries.get(convId);

		if (!entry || entry.real === undefined || !entry.keep) return null;

		if (messages.length < entry.length || replacedUpTo !== entry.replacedUpTo) return null;

		return entry.real + estimateRequestTokens(messages.slice(entry.length));
	}

	reset(convId: string): void {
		this.entries.delete(convId);
	}
}
