/**
 * Learn the token scale from every SUCCESSFUL reply (C-468).
 *
 * Our size estimate is characters / 3.5, only about right for prose; code, JSON and tool output can use far more tokens per character. The scale that
 * corrects it (token-scale.ts) used to be learned only from a REFUSED request, so a chat had to crash once before the mid-run compactor (70% of the
 * window) and `fitToContext` (85%) saw the real size. The server reports the real prompt size on every reply (timings: `prompt_n` tokens processed
 * plus `cache_n` tokens reused from its cache), so each reply teaches the scale, and the next check, in the same run, already knows.
 */
import { estimateRequestTokens } from './context-fit.js';
import { recordServerSize } from './server-size.js';
import { observeRealTokens, tokenScale } from './token-scale.js';
import type { ApiChatMessageData, CoreTimings } from './types.js';

/**
 * `timings` are the server's counts for the reply to `sent`; `extraTokens` is what the request carried besides these messages (the tool
 * definitions, notes) and was estimated in. True when the scale went up.
 */
export function calibrateFromReply(timings: CoreTimings | undefined, sent: ApiChatMessageData[], extraTokens: number, convId: string = ''): boolean {
	const real = (timings?.prompt_n ?? 0) + (timings?.cache_n ?? 0);

	if (!(real > 0)) return false;

	const before = tokenScale();
	const estimated = estimateRequestTokens(sent) + extraTokens;

	observeRealTokens(real, estimated);
	// the estimate again, with the scale this reply just taught: later sizes are measured against it
	recordServerSize(real, estimateRequestTokens(sent) + extraTokens, estimated, convId);

	return tokenScale() > before;
}
