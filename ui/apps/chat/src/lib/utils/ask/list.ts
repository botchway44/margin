/**
 * The list of selected things (docs/plans/select-and-ask.md 3.1, 3.4). Pure functions: the store holds the lists, these decide. An item's number is its place
 * in the list, so removing or moving renumbers everything at once. Every cap refuses with a reason (never silently) or cuts the quote and says `cut`.
 */
import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
import { COMPACTION } from '#lib/constants/compaction.constants.ts';
import type { AskItem } from '#lib/types/index.ts';
import { cpLength, cpSlice } from '#lib/utils/pins-block.ts';

export type AskRefusal = 'characters' | 'items' | 'pictures';

export type AddResult = { ok: true; items: AskItem[] } | { ok: false; reason: AskRefusal };

/** The characters of all quotes together. */
export function quoteChars(items: readonly AskItem[]): number {
	return items.reduce((n, i) => n + cpLength(i.quote ?? ''), 0);
}

export function pictureCount(items: readonly AskItem[]): number {
	return items.filter((i) => i.picture).length;
}

/** Adds an item at the end, or says which cap stops it. A quote over its cap, or over what is left of the total, is cut (and `cut` says so). */
export function addItem(items: readonly AskItem[], item: AskItem): AddResult {
	if (items.length >= ASK_LIMITS.MAX_ITEMS) return { ok: false, reason: 'items' };

	if (item.picture && pictureCount(items) >= ASK_LIMITS.MAX_PICTURES) return { ok: false, reason: 'pictures' };

	let next = item;

	if (item.quote !== undefined) {
		const room = ASK_LIMITS.MAX_TOTAL - quoteChars(items);

		if (room <= 0) return { ok: false, reason: 'characters' };

		const allowed = Math.min(ASK_LIMITS.MAX_QUOTE, room);

		if (cpLength(item.quote) > allowed) next = { ...item, cut: true, quote: cpSlice(item.quote, allowed) };
	}

	return { items: [...items, next], ok: true };
}

export function removeItem(items: AskItem[], id: string): AskItem[] {
	return items.some((i) => i.id === id) ? items.filter((i) => i.id !== id) : items;
}

/** Moves an item to a place (0 is first); a place past either end stops at the end. */
export function moveItem(items: AskItem[], id: string, to: number): AskItem[] {
	const from = items.findIndex((i) => i.id === id);

	if (from === -1) return items;

	const target = Math.min(Math.max(0, to), items.length - 1);

	if (target === from) return items;

	const next = items.filter((i) => i.id !== id);

	next.splice(target, 0, items[from]);

	return next;
}

export function setComment(items: AskItem[], id: string, comment: string): AskItem[] {
	return items.map((i) => (i.id === id ? { ...i, comment: cpSlice(comment, ASK_LIMITS.MAX_COMMENT) } : i));
}

/** About how many tokens the things are (the quotes and comments at the app's characters per token, and a picture at its measured size). */
export function askTokens(items: readonly AskItem[]): number {
	const chars = items.reduce((n, i) => n + cpLength(i.quote ?? '') + cpLength(i.comment), 0);

	return Math.ceil(chars / COMPACTION.CHARS_PER_TOKEN) + pictureCount(items) * COMPACTION.TOKENS_PER_IMAGE;
}
