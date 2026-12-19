/**
 * The server's own count of the request size (C-480). Every reply reports `prompt_n + cache_n` (calibration.ts); this keeps the latest one beside
 * what we estimated for the same request, so the next size we quote is "the server's count, plus what was added since" and says so, instead of
 * an estimate that may be off by a fifth. One record for the page (like the token scale); a different chat's count is refused as implausible.
 */
let last: { real: number; estimated: number } | null = null;

/** The added part since the last count may not exceed this share of it, or the count belongs to something else. */
const MAX_GROWTH = 1.5;
const GROWTH_SLACK = 2000;

export function recordServerSize(real: number, estimated: number): void {
	last = real > 0 && estimated > 0 ? { estimated, real } : null;
}

export function resetServerSize(): void {
	last = null;
}

export interface SizeNow {
	tokens: number;
	/** True when the number rests on the server's count (plus the estimate of what came after it). */
	fromServer: boolean;
}

/** The size now: built on the server's last count when it still fits this request, else the estimate. */
export function sizeNow(estimated: number): SizeNow {
	if (last && estimated >= last.estimated && estimated <= last.estimated * MAX_GROWTH + GROWTH_SLACK) {
		return { fromServer: true, tokens: last.real + (estimated - last.estimated) };
	}

	return { fromServer: false, tokens: estimated };
}
