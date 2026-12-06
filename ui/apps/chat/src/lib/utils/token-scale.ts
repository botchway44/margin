/**
 * Our token estimates (3.5 characters per token) are only about right for ordinary prose. Code,
 * minified text and other languages can use several times more tokens per character. When the
 * server refuses a request and tells us its real size ("request (64092 tokens) exceeds ..."), we
 * learn how far off we were and scale every later estimate, so compaction triggers in time and
 * summary requests are cut down to a size that really fits.
 *
 * One number for the whole page, only ever raised from what the server reports, capped at 8.
 */
const MAX_SCALE = 8;

let scale = 1;

export function tokenScale(): number {
	return scale;
}

/** `estimated` is what the estimators said (already scaled), `real` is what the server counted. */
export function observeRealTokens(real: number, estimated: number): void {
	if (!(real > 0) || !(estimated > 0) || real <= estimated * 1.1) return;

	scale = Math.min(MAX_SCALE, scale * (real / estimated));
}

export function resetTokenScale(): void {
	scale = 1;
}
