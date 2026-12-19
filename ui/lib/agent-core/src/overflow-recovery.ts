/**
 * Recover from "request exceeds the available context size" (C-468).
 *
 * A tool run can outgrow the window between two checks. The server then refuses the request and says how big it really was. The run must not stop:
 * it learns the real size (so every later estimate is right), shrinks the request below a safe share of the window, and sends it again.
 * This is the one place both the app and margin-cli use. The caller does the sending and the retry count (at most `MAX_OVERFLOW_RETRIES`).
 */
import { estimateRequestTokens, fitToContext } from './context-fit.js';
import { observeRealTokens } from './token-scale.js';
import type { ApiChatMessageData } from './types.js';

/** A request that was refused is retried this many times at most, each time smaller. */
export const MAX_OVERFLOW_RETRIES = 2;
/** The share of the window a retry aims for, per attempt number (1 then 2): the second try is stricter. */
export const RETRY_TARGETS = [0.6, 0.4] as const;

export interface Overflow {
	/** The window the server loaded, in tokens. */
	contextTokens: number;
	/** What the refused request really was, in tokens. */
	promptTokens: number;
}

const MESSAGE_FORM = /request \((\d+) tokens\) exceeds the available context size \((\d+) tokens\)/;

/** The sizes of an overflow error: the app's `contextInfo`, or the numbers in the server's message (margin-cli). Null for any other error. */
export function readOverflow(error: unknown): Overflow | null {
	if (!(error instanceof Error)) return null;

	const info = (error as Error & { contextInfo?: { n_ctx?: number; n_prompt_tokens?: number } }).contextInfo;

	if (info && (info.n_prompt_tokens ?? 0) > 0 && (info.n_ctx ?? 0) > 0) {
		return { contextTokens: info.n_ctx ?? 0, promptTokens: info.n_prompt_tokens ?? 0 };
	}

	const match = MESSAGE_FORM.exec(error.message);

	return match ? { contextTokens: Number(match[2]), promptTokens: Number(match[1]) } : null;
}

/** The size a retry aims for, in tokens, for retry number `attempt` (1-based) of a window of `contextTokens`. */
export function retryTarget(contextTokens: number, attempt: number): number {
	return Math.floor(contextTokens * (RETRY_TARGETS[Math.min(attempt, RETRY_TARGETS.length) - 1] ?? RETRY_TARGETS[RETRY_TARGETS.length - 1]));
}

/**
 * Learns the real size from the refusal, then trims the request (old tool results stubbed, the biggest cut) to `target` tokens, whatever the
 * auto-compact setting says: the alternative is the run dying. `extraTokens` is what the request carried besides these messages (tool
 * definitions, notes). Null when nothing could be cut, so sending again would repeat the refusal.
 */
export function shrinkAfterOverflow(
	messages: ApiChatMessageData[],
	overflow: Overflow,
	extraTokens: number,
	attempt = 1
): ApiChatMessageData[] | null {
	observeRealTokens(overflow.promptTokens, estimateRequestTokens(messages) + extraTokens);

	const before = estimateRequestTokens(messages);
	const shrunk = fitToContext(messages, Math.max(1, retryTarget(overflow.contextTokens, attempt) - extraTokens));

	return estimateRequestTokens(shrunk) < before ? shrunk : null;
}
