/**
 * Where the person's own (visible) browser is not there, a browser_open with where="app" is done in the background browser instead, and the
 * result says so plainly. ONLY for "not there": a refused address, a redirect to another site, a time-out or any page error is a real answer
 * and stays an error. And never the other way: nothing here moves a call from the background browser to the visible one.
 */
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
	const background = async (why: FallbackWhy) => ({ reply: await runs.background(signal), why });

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

const NOTE_START = '[Margin] Your browser is not available here (';

/** The first line of a result that came from the background browser because the visible one was not there (outside any fence: the app wrote it). */
export function fallbackNote(why: FallbackWhy, tab?: number): string {
	const named = tab === undefined ? 'bg-N' : tabName('background', tab);

	return `${NOTE_START}${FALLBACK_WHY[why]}); I used the background browser, which is signed out. The tab is ${named}: browser_show and downloads do not work on it.`;
}

/** Did this result come from the background browser because the visible one was not there? Then the signed-in approval line must not claim the person's browser was used. */
export function isFallbackResult(content: string): boolean {
	return content.startsWith(NOTE_START);
}

/**
 * A Blocked signed-in browser turns a page OPEN into a background open (the model is not told to give up). Every other call on it, and a call the
 * person rejected, keeps its refusal.
 */
export function blockedOpenFallback(toolName: string, args: Record<string, unknown> | null, decision: SignedInDecision | null): FallbackWhy | null {
	return toolName === 'browser_open' && args?.where === 'app' && decision?.action === 'refuse' && decision.message === SIGNED_IN_BLOCKED ? 'blocked' : null;
}
