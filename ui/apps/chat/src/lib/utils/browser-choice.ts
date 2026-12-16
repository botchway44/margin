/**
 * "Use your signed-in browser?": the question asked before the FIRST use of the person's visible, signed-in browser by a page open (browser_open with where="app")
 * that would otherwise run silently, because the person set "Acting as you" to Always allow (docs/plans/browser-choice.md, slice 3). Pure: no store, no network.
 *
 * It is asked ONLY when the open would run on the saved setting. Needs approval already shows its own card (nobody is asked twice), Blocked falls back to the
 * hidden browser with no card, and every other signed-in call keeps its own ask. The asking is skipped when the person has already said it, in any of four ways.
 */
import type { SignedInDecision } from '#lib/utils/signed-in-access.ts';

export const FIRST_USE_TITLE = 'Use your signed-in browser?';
export const FIRST_USE_ONCE = 'Allow once';
export const FIRST_USE_CHAT = 'Allow for this chat';
export const FIRST_USE_BACKGROUND = 'Use the background browser';
/** the one line under the question, one text for the card (rule: one decision, one short line) */
export const firstUseLine = (host: string): string => `To open ${host || 'a page'} as you. Background work normally uses the hidden browser, which is signed out.`;
/** the line above the message box while "Allow for this chat" is on, and its way out */
export const FIRST_USE_ON_LINE = 'Your signed-in browser is allowed in this chat.';
export const FIRST_USE_ASK_AGAIN = 'Ask again';

const APOS = "['’]";
/** The person's own words for THEIR browser. Narrow on purpose: "a browser" and "the browser" alone do not match; a needless skip only happens when they already speak of their browser. */
const OWN_BROWSER: readonly RegExp[] = [
	/\bmy (own |signed-in |signed in |visible )?browser\b/i,
	/\bthe (visible|app|signed-in|signed in) browser\b/i,
	new RegExp(`\\b(the )?browser i(${APOS}m| am) (logged|signed) in\\b`, 'i'),
	new RegExp(`\\bwhere i(${APOS}m| am) (logged|signed) in\\b`, 'i'),
	new RegExp(`\\bmargin${APOS}?s browser\\b`, 'i')
];

export const mentionsOwnBrowser = (text: string): boolean => OWN_BROWSER.some((rule) => rule.test(text));

export interface FirstUseInput {
	toolName: string;
	/** the call's `where` */
	where: unknown;
	/** what decideSignedIn said (null: not a signed-in call) */
	decision: SignedInDecision | null;
	/** the "Always allow everything in my signed-in browser" switch */
	everything: boolean;
	/** the person's latest message of this turn */
	userText: string;
	/** a desktop bridge exists: without one there is no signed-in browser to ask about (the open falls back to the hidden one) */
	hasBridge: boolean;
	/** this chat has "Allow for this chat" from this card */
	chatGranted: boolean;
	/** this chat already has an app tab; null when it is not known yet (the caller reads it only when every other rule has said ask) */
	chatHasTab: boolean | null;
}

/** Should the card be shown for this call? Every rule here only ever REMOVES the ask, never adds one beyond the show rule at the top. */
export function firstUseAsk(input: FirstUseInput): boolean {
	if (input.toolName !== 'browser_open' || input.where !== 'app') return false;

	// the show rule: Always allow on the saved level, and nothing more specific. Anything else (ask, refuse) has its own answer already.
	if (input.decision?.action !== 'run' || input.decision.by !== 'setting') return false;

	if (!input.hasBridge || input.everything || input.chatGranted || input.chatHasTab === true) return false;

	return !mentionsOwnBrowser(input.userText);
}
