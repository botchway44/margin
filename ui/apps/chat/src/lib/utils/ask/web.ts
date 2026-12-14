/**
 * The live browser as selected things (docs/plans/select-and-ask.md 3.7, 3.8). Pure. A web page is a stranger: what the desktop app sends is checked AGAIN here
 * (strings only, a web address, the quote cap), words become a card whose source says "a web page", and the words under an area are asked of the page in CSS
 * pixels (the picture is a fraction of the page, as everywhere else). Nothing here touches the page, the desktop bridge or the model.
 */
import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
import type { AskBox, AskItem } from '#lib/types/index.ts';
import { LABELS } from '#lib/utils/ask/place.ts';
import type { BrowserSize } from '#lib/utils/annotate/browser-surface.ts';
import { cpLength, cpSlice, sanitizePinText } from '#lib/utils/pins-block.ts';

export type WebRefusal = 'password' | 'empty' | 'address' | 'failed' | 'changed';

export interface WebWords {
	text: string;
	title: string;
	url: string;
}

export type WebWordsReply = { ok: true; words: WebWords } | { ok: false; reason: WebRefusal };

/** One plain line for each reason nothing was taken from the page. */
export const WEB_REFUSAL_TEXT: Record<WebRefusal, string> = {
	address: 'Margin can only ask about a web page it opened, not this address.',
	empty: 'Select some words on the page first.',
	changed: 'The page changed after the picture was taken, so nothing was taken from it. Ask again.',
	failed: 'The page did not answer. Try again.',
	password: 'This page has a password box, so nothing was taken from it.'
};

const REASONS: readonly string[] = ['password', 'empty', 'address', 'failed', 'changed'];
const MAX_URL = 2000;
const WEB_ADDRESS = /^https?:\/\/[^\s\u0000-\u001f]+$/;

/** A web (http or https) address, on one line: the only kind a card may name. */
export function isWebAddress(url: string): boolean {
	return WEB_ADDRESS.test(url) && url.length <= MAX_URL;
}

function isRefusal(value: string): value is WebRefusal {
	return REASONS.includes(value);
}

/** The desktop app's message about words selected on the live page (ask:words), read as data: nothing odd gets through. */
export function readWebWords(payload: object): WebWordsReply {
	const record: Record<string, unknown> = { ...payload };

	if (record.ok !== true) return { ok: false, reason: typeof record.reason === 'string' && isRefusal(record.reason) ? record.reason : 'failed' };

	const { text, title, url } = record;

	if (typeof text !== 'string' || typeof url !== 'string') return { ok: false, reason: 'failed' };

	if (!text.trim()) return { ok: false, reason: 'empty' };

	if (!isWebAddress(url)) return { ok: false, reason: 'address' };

	return { ok: true, words: { text: text.trim(), title: typeof title === 'string' ? title : '', url } };
}

const clean = (text: string, max: number) => cpSlice(sanitizePinText(text, max), max);

/** The selected words of a page as one card: the quote is cut at its cap (and says so); the title falls back to the address. */
export function itemFromWebWords(words: WebWords, id: string): AskItem {
	const cut = cpLength(words.text) > ASK_LIMITS.MAX_QUOTE;
	const title = clean(words.title, ASK_LIMITS.MAX_TITLE) || clean(words.url, ASK_LIMITS.MAX_TITLE);

	return {
		at: {},
		comment: '',
		id,
		kind: 'words',
		quote: cut ? cpSlice(words.text, ASK_LIMITS.MAX_QUOTE) : words.text,
		source: { from: 'web', label: LABELS.web, title: title || 'Web page', where: clean(words.url, MAX_URL) },
		...(cut ? { cut: true } : {})
	};
}

export interface BoxWordsRequest {
	marks: { id: string; kind: 'box'; x: number; y: number; w: number; h: number }[];
	origin: 'page' | 'viewport';
	max: number;
	tab: number;
}

/** What to ask the page for a box of the picture (fractions): the words under it, in CSS pixels of the picture's own origin, up to the quote cap. */
export function boxWordsRequest(box: AskBox, size: BrowserSize, tab: number): BoxWordsRequest {
	return {
		marks: [{ h: box.h * size.cssHeight, id: 'ask', kind: 'box', w: box.w * size.cssWidth, x: box.x * size.cssWidth, y: box.y * size.cssHeight }],
		max: ASK_LIMITS.MAX_QUOTE,
		origin: size.mode,
		tab
	};
}

export type BoxWords = { ok: true; text: string; cut: boolean } | { ok: false; reason: 'password' | 'changed' | 'failed' };

/** The page's answer to a box: its words (cut at the cap), or why there are none. A page with a password box, now or since the picture, gives nothing. */
export function readBoxWords(reply: Record<string, unknown>): BoxWords {
	if (reply.password === true) return { ok: false, reason: 'password' };

	if (reply.reason === 'changed') return { ok: false, reason: 'changed' };

	if (reply.ok !== true) return { ok: false, reason: 'failed' };

	const marks: unknown = reply.marks;
	const mine = Array.isArray(marks) ? marks.find((m: unknown) => typeof m === 'object' && m !== null && 'id' in m && m.id === 'ask') : undefined;
	const text = typeof mine === 'object' && mine !== null && 'text' in mine && typeof mine.text === 'string' ? mine.text : '';

	return { cut: cpLength(text) >= ASK_LIMITS.MAX_QUOTE, ok: true, text };
}
