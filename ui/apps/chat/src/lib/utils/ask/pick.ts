/**
 * Pick sections on the live page (docs/plans/pick-on-live-page.md). Pure. The desktop app's pick layer runs in a stranger's page, so what it says arrives here
 * AGAIN checked: strings only, a web address, the quote cap, known event names, ids. A picked block becomes a card with the tab's address and title (never the
 * page's claim), the heading path as its place, and the visible words as the quote. The card's id is the pick's id, so a bubble on the page finds its card.
 * The comment is never from the page: it is typed in Margin's own bar. Nothing here touches the page, the bridge or the model.
 */
import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
import type { AskItem } from '#lib/types/index.ts';
import { LABELS } from '#lib/utils/ask/place.ts';
import { isWebAddress, type WebRefusal } from '#lib/utils/ask/web.ts';
import { cpLength, cpSlice, sanitizePinText } from '#lib/utils/pins-block.ts';

export type PickRefusal = WebRefusal | 'unseen' | 'changing';

export const PICK_REFUSAL_TEXT: Record<PickRefusal, string> = {
	address: 'Margin can only pick on a web page it opened, not this address.',
	changed: 'The page changed, so picking stopped. Pick again.',
	changing: 'The page was changing while it was being read, so nothing was taken. Try again.',
	empty: 'There are no words there to pick.',
	failed: 'The page did not answer. Try again.',
	password: 'This page has a password box, so nothing was taken from it.',
	unseen: 'Only what is on the screen can be picked. Scroll it into view and try again.'
};

/** Said when nothing readable is painted where the words are (they are hidden, covered or the same colour as what is behind them). */
export const PICK_COVERED_TEXT = 'Nothing readable is shown there (it is hidden or covered), so nothing was picked.';

/** Said when only part of a pick could be checked against the screen. */
export const PICK_PARTIAL_TEXT = 'Only the part of this that is on the screen was checked, so the rest was left out.';

/** Said when a whole page could only be checked down to some height. */
/** Said when some pieces of a page were left out because they could not be shown to be readable. */
export const leftOutText = (n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'} of the page ${n === 1 ? 'was' : 'were'} left out: hidden, covered or not possible to check.`;

export const wholePartialText = (px: number) => `Only the first ${px} px of the page were checked, so the rest was left out.`;

/** Why pick mode ended, in one line. */
export const PICK_ENDED_TEXT = {
	exit: '',
	failed: 'The page stopped answering, so picking ended.',
	navigated: 'The page moved, so picking ended. Your picks stay in the chat.',
	removed: 'This page keeps removing the picker, so picking ended.',
	restarted: '',
	stopped: ''
} as const;

export type PickEndedWhy = keyof typeof PICK_ENDED_TEXT;

export interface Picked {
	/** the page was longer than what could be checked against what is painted: the rest is left out */
	partial?: boolean;
	/** how many pieces of the page could not be shown to be readable and were left out (hidden, covered or not checkable) */
	leftOut?: number;
	/** how far down the page (CSS px) was checked, for the whole page */
	checkedHeight?: number;
	text: string;
	cut: boolean;
	kind: string;
	heading: string;
	title: string;
	url: string;
}

export type PickedReply = { ok: true; picked: Picked } | { ok: false; reason: PickRefusal };

const REASONS: readonly string[] = ['password', 'empty', 'address', 'failed', 'changed', 'unseen', 'changing'];
const isRefusal = (v: string): v is PickRefusal => REASONS.includes(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const clean = (text: string, max: number) => cpSlice(sanitizePinText(text, max), max);

/** The desktop app's answer to "make a card of this pick" (or of the whole page), read as data. */
export function readPicked(reply: object): PickedReply {
	const r: Record<string, unknown> = { ...reply };

	if (r.ok !== true) return { ok: false, reason: typeof r.reason === 'string' && isRefusal(r.reason) ? r.reason : 'failed' };

	if (typeof r.text !== 'string' || typeof r.url !== 'string') return { ok: false, reason: 'failed' };

	if (!r.text.trim()) return { ok: false, reason: 'empty' };

	if (!isWebAddress(r.url)) return { ok: false, reason: 'address' };

	return { ok: true, picked: { cut: r.cut === true, partial: r.partial === true, ...(typeof r.leftOut === 'number' ? { leftOut: r.leftOut } : {}), ...(typeof r.checkedHeight === 'number' ? { checkedHeight: r.checkedHeight } : {}), heading: str(r.heading), kind: str(r.kind), text: r.text, title: str(r.title), url: r.url } };
}

export type PickEvent =
	| { type: 'idle' }
	| { type: 'pending'; id: string; kind: string; preview: string; count: number; partial: boolean }
	| { type: 'bubble' | 'changed' | 'drop'; id: string }
	| { type: 'exit' | 'password' }
	| { type: 'note'; note: 'covered' | 'unseen' | 'changing' }
	| { type: 'ended'; why: PickEndedWhy };

const isWhy = (v: string): v is PickEndedWhy => v in PICK_ENDED_TEXT;

/** One event from the desktop app's `pickNext`, read as data: anything unknown is "idle". */
export function readPickEvent(reply: object): PickEvent {
	const r: Record<string, unknown> = { ...reply };
	const id = typeof r.id === 'string' && r.id.length > 0 && r.id.length <= 64 ? r.id : null;

	switch (r.type) {
		case 'pending':
			return id ? { count: typeof r.count === 'number' ? r.count : 1, id, kind: str(r.kind), partial: r.partial === true, preview: str(r.preview).slice(0, 160), type: 'pending' } : { type: 'idle' };
		case 'bubble':
		case 'changed':
		case 'drop':
			return id ? { id, type: r.type } : { type: 'idle' };
		case 'note':
			return r.note === 'covered' || r.note === 'unseen' || r.note === 'changing' ? { note: r.note, type: 'note' } : { type: 'idle' };
		case 'exit':
		case 'password':
			return { type: r.type };
		case 'ended':
			return { type: 'ended', why: typeof r.why === 'string' && isWhy(r.why) ? r.why : 'stopped' };
		default:
			return { type: 'idle' };
	}
}

function titleOf(picked: Picked): string {
	return clean(picked.title, ASK_LIMITS.MAX_TITLE) || clean(picked.url, ASK_LIMITS.MAX_TITLE) || 'Web page';
}

/** One pick as a card: its id is the pick's id; the heading path is its place; the words are the quote. */
export function itemFromPick(picked: Picked, id: string, comment = ''): AskItem {
	const cut = picked.cut || cpLength(picked.text) > ASK_LIMITS.MAX_QUOTE;
	const heading = clean(picked.heading, ASK_LIMITS.MAX_HEADING);

	return {
		at: heading ? { heading } : {},
		comment: cpSlice(comment, ASK_LIMITS.MAX_COMMENT),
		id,
		kind: 'words',
		quote: cpSlice(picked.text.trim(), ASK_LIMITS.MAX_QUOTE),
		source: { from: 'web', label: LABELS.web, title: titleOf(picked), where: clean(picked.url, 2000) },
		...(cut ? { cut: true } : {})
	};
}

/** "This whole page" as a TEXT card: the visible words of the page in order, cut at the quote cap, and no picture. */
export function itemFromWholePage(page: { text: string; cut: boolean; title: string; url: string }, id: string): AskItem {
	const cut = page.cut || cpLength(page.text) > ASK_LIMITS.MAX_QUOTE;

	return {
		at: {},
		comment: '',
		id,
		kind: 'page',
		quote: cpSlice(page.text.trim(), ASK_LIMITS.MAX_QUOTE),
		source: { from: 'web', label: LABELS.web, title: titleOf({ ...page, heading: '', kind: 'page' }), where: clean(page.url, 2000) },
		...(cut ? { cut: true } : {})
	};
}
