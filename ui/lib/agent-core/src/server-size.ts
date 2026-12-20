/**
 * The server's own count of the request size (C-480). Every reply reports `prompt_n + cache_n` (calibration.ts); this keeps the latest one beside
 * what we estimated for the same request, so the next size we quote is "the server's count, plus what was added since" and says so, instead of
 * an estimate that may be off by a fifth. One record for the page (like the token scale); a different chat's count is refused as implausible.
 */
interface Counted {
	real: number;
	estimated: number;
	ratio: number;
}

/** One record per chat (the key is its id; '' when the caller has none), so one chat's count never reaches another's request. */
const counts = new Map<string, Counted>();
/** Chats kept at most: the oldest goes first, so the map cannot grow without bound. */
const MAX_CHATS = 20;
/** The measured durations (ms) of the latest summaries, for what the gauge says a compaction costs. */
const summaryTimes: number[] = [];
const KEEP_TIMES = 5;

/** The added part since the last count may not exceed this share of it, or the count belongs to something else. */
const MAX_GROWTH = 1.5;
const GROWTH_SLACK = 2000;

/** `estimated` is our estimate for the same request now (with the scale it just taught); `estimatedBefore` the one the check was made with (default: the same). */
export function recordServerSize(real: number, estimated: number, estimatedBefore: number = estimated, convId: string = ''): void {
	counts.delete(convId);

	if (!(real > 0 && estimated > 0 && estimatedBefore > 0)) return;

	counts.set(convId, { estimated, ratio: real / estimatedBefore, real });

	if (counts.size > MAX_CHATS) {
		const oldest = counts.keys().next().value;

		if (oldest !== undefined) counts.delete(oldest);
	}
}

/** How far our estimate was from the server's count at the last step, or null when it was never checked: 1.12 means the server counted 12% more. */
export function lastRatio(convId: string = ''): number | null {
	return counts.get(convId)?.ratio ?? null;
}

export function recordSummaryMs(ms: number): void {
	if (!(ms > 0)) return;

	summaryTimes.push(ms);

	if (summaryTimes.length > KEEP_TIMES) summaryTimes.shift();
}

/** The median of the latest measured summaries, in ms, or null before any was measured. */
export function typicalSummaryMs(): number | null {
	if (summaryTimes.length === 0) return null;

	const sorted = [...summaryTimes].sort((a, b) => a - b);

	return sorted[Math.floor(sorted.length / 2)];
}

export function resetSummaryTimes(): void {
	summaryTimes.length = 0;
}

/** Forget one chat's count, or every chat's (no argument: the model changed). */
export function resetServerSize(convId?: string): void {
	if (convId === undefined) counts.clear();
	else counts.delete(convId);
}

export interface SizeNow {
	tokens: number;
	/** True when the number rests on the server's count (plus the estimate of what came after it). */
	fromServer: boolean;
}

/** The size now: built on the server's last count when it still fits this request, else the estimate. */
export function sizeNow(estimated: number, convId: string = ''): SizeNow {
	const last = counts.get(convId);

	if (last && estimated >= last.estimated && estimated <= last.estimated * MAX_GROWTH + GROWTH_SLACK) {
		return { fromServer: true, tokens: last.real + (estimated - last.estimated) };
	}

	return { fromServer: false, tokens: estimated };
}
