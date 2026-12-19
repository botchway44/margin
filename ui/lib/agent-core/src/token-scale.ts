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

/** One scale. The app shares a single instance (below). Holding one per session is a step toward the CLI having its own: it only becomes true once the estimators take a scale instead of reading the page-wide `tokenScale()` (plan S3 and S4, the agent-core-cli plan (not in this repo)). */
export class TokenScale {
	private scale = 1;

	value(): number {
		return this.scale;
	}

	/** `estimated` is what the estimators said (already scaled), `real` is what the server counted. */
	observe(real: number, estimated: number): void {
		if (!(real > 0) || !(estimated > 0) || real <= estimated * 1.1) return;

		this.scale = Math.min(MAX_SCALE, this.scale * (real / estimated));
	}

	reset(): void {
		this.scale = 1;
	}
}

/** The page's own scale: what `tokenScale()` and the estimators read. */
export const pageTokenScale = new TokenScale();

export function tokenScale(): number {
	return pageTokenScale.value();
}

/** `estimated` is what the estimators said (already scaled), `real` is what the server counted. */
export function observeRealTokens(real: number, estimated: number): void {
	pageTokenScale.observe(real, estimated);
}

export function resetTokenScale(): void {
	pageTokenScale.reset();
}
