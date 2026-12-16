/**
 * Where the person's own (visible) browser is not there, a browser_open with where="app" is done in the background browser instead, and the
 * result says so plainly. ONLY for "not there": a refused address, a redirect to another site, a time-out or any page error is a real answer
 * and stays an error. And never the other way: nothing here moves a call from the background browser to the visible one.
 */
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { tabName } from '#lib/utils/browser-tool.ts';
import { SIGNED_IN_BLOCKED, type SignedInDecision } from '#lib/utils/signed-in-access.ts';

/** Why the visible browser could not be used, as the words the model reads. One fixed phrase per case: no page or error text goes in. */
export const FALLBACK_WHY = {
	blocked: 'it is blocked in the settings',
	'chose-background': 'the person chose the background browser',
	'no-bridge': 'this is not the desktop app',
	'not-running': 'it is not running',
	'tab-limit': 'all of its 12 tabs for this chat are open',
	'taken-over': 'the person has taken it over'
} as const;

export type FallbackWhy = keyof typeof FALLBACK_WHY;

/** The one word the desktop app puts on an open it could not do for lack of a visible browser (`unavailable` in desktop/browser/controller.js). */
export function asFallbackWhy(word: string): FallbackWhy | null {
	return word === 'taken-over' || word === 'tab-limit' ? word : null;
}

type Reply = { ok?: boolean; tab?: number; unavailable?: string };

export interface OpenRuns<R extends Reply> {
	/** told right before the background browser is asked, so a result that fails after this point (even a thrown one) is still marked as a fallback */
	onFallback?: (why: FallbackWhy) => void;
	/** the visible browser (the desktop bridge); it may throw */
	app: (signal?: AbortSignal) => Promise<R>;
	/** the hidden browser */
	background: (signal?: AbortSignal) => Promise<R>;
}

export function hasAppBrowser(): boolean {
	return typeof window !== 'undefined' && Boolean(window.desktop?.browser);
}

/**
 * Open a page for where="app". `already` is a reason known before asking (Blocked, or the person's own answer): then the visible browser is not asked at all.
 * Returns the reply, and `why` when the background browser did it.
 */
export async function openWithFallback<R extends Reply>(runs: OpenRuns<R>, signal?: AbortSignal, already?: FallbackWhy): Promise<{ reply: R; why: FallbackWhy | null }> {
	const background = async (why: FallbackWhy) => {
		runs.onFallback?.(why);

		return { reply: await runs.background(signal), why };
	};

	if (already) return background(already);

	if (!hasAppBrowser()) return background('no-bridge');

	let reply: R;

	try {
		reply = await runs.app(signal);
	} catch (error) {
		// a stopped turn is the person's, not a missing browser
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return background('not-running');
	}

	const why = !reply.ok && typeof reply.unavailable === 'string' ? asFallbackWhy(reply.unavailable) : null;

	return why ? background(why) : { reply, why: null };
}

/** The first line of a result that came from the background browser because the visible one was not there (outside any fence: the app wrote it). */
export function fallbackNote(why: FallbackWhy, tab?: number): string {
	const where = tab === undefined ? '' : ` The tab is ${tabName('background', tab)}: browser_show and downloads do not work on it.`;

	return `[Margin] Your browser is not available here (${FALLBACK_WHY[why]}); I used the background browser, which is signed out.${where}`;
}

/** A result of a page open that went to the background browser: the note first (also on an error), and the flag, so nothing is decided by matching words. */
export function asFallback(result: ToolExecutionResult, why: FallbackWhy | null, tab?: number): ToolExecutionResult {
	return why ? { ...result, content: `${fallbackNote(why, tab)}\n${result.content}`, fallback: true } : result;
}

/**
 * What is known BEFORE the signed-in card could be shown, so the person is never asked about a browser that will not be used:
 * a page OPEN with no desktop bridge (nothing signed in exists here), or a Blocked signed-in browser (the model is not told to give up).
 * Every other call on it, and a call the person rejected, keeps its refusal or its card. A taken-over browser or a full tab limit cannot be known in advance.
 */
export function openFallbackBeforeAsk(toolName: string, args: Record<string, unknown> | null, decision: SignedInDecision | null): FallbackWhy | null {
	if (toolName !== 'browser_open' || args?.where !== 'app') return null;

	if (!hasAppBrowser()) return 'no-bridge';

	return decision?.action === 'refuse' && decision.message === SIGNED_IN_BLOCKED ? 'blocked' : null;
}
