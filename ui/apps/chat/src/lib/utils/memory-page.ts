/** Words and links of the Memory page, in one place (rows say one short line; nothing here knows how a row looks). */
import { ROUTES } from '#lib/constants/routes.constants.ts';
import type { MemoryChatRow, MemoryPart, NoteKey } from '#lib/services/memory-page.service.ts';
import type { Page } from '#lib/utils/infinite-list.svelte.ts';
import { resolve } from '$app/paths';

/** How many rows one page of a list holds; a longer list loads the rest as the person scrolls (C-94). */
export const MEMORY_PAGE_SIZE = 50;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "4 notes, 11 stored parts": the one line under a chat. */
export function chatLine(row: Pick<MemoryChatRow, 'notes' | 'parts'>): string {
	if (!row.notes && !row.parts) return 'Nothing stored yet';

	return [
		row.notes ? count(row.notes, 'note') : '',
		row.parts ? count(row.parts, 'stored part') : ''
	]
		.filter(Boolean)
		.join(', ');
}

/** "Tue 9 Dec, 08:02", or '' for a part whose messages carried no times. */
export function whenText(ms: number): string {
	return ms > 0
		? new Date(ms).toLocaleString([], {
				day: 'numeric',
				hour: '2-digit',
				minute: '2-digit',
				month: 'short',
				weekday: 'short'
			})
		: '';
}

/** The one line under a stored part: when it was, and what it holds. */
export function partLine(
	part: Pick<MemoryPart, 'kind' | 'from' | 'decisions' | 'actions' | 'parts'>
): string {
	const holds =
		part.kind === 'group'
			? count(part.parts, 'earlier part')
			: [
					part.decisions ? count(part.decisions, 'decision') : '',
					part.actions ? count(part.actions, 'action') : ''
				]
					.filter(Boolean)
					.join(', ') || 'Nothing recorded';

	return [whenText(part.from), holds].filter(Boolean).join(' · ');
}

/** A chat that was deleted keeps its memory, so the page says so instead of showing an id. */
export const chatTitle = (name: string | null) => name || 'A chat that was deleted';

/** A local list as pages, so a long list loads like a stored one (InfiniteList): the cursor is how many rows were given. */
export function localPage<T>(items: T[], cursor: string | null, size = MEMORY_PAGE_SIZE): Page<T> {
	const start = cursor ? Number(cursor) : 0;
	const end = start + size;

	return {
		hasMore: end < items.length,
		items: items.slice(start, end),
		nextCursor: end < items.length ? String(end) : null
	};
}

/** Every Memory address, built from the route ids (so a renamed route fails the build, not the person). */
export const memoryLinks = {
	about: (key: string) => resolve(ROUTES.MEMORY_ABOUT, { key }),
	chat: (id: string) => resolve(ROUTES.MEMORY_CHAT, { id }),
	list: () => resolve(ROUTES.MEMORY),
	node: (id: string, nid: string) => resolve(ROUTES.MEMORY_NODE, { id, nid }),
	note: (id: string, key: NoteKey) => resolve(ROUTES.MEMORY_NOTE, { id, key }),
	olderPins: (id: string) => resolve(ROUTES.MEMORY_OLDER_PINS, { id }),
	pin: (id: string, pid: string) => resolve(ROUTES.MEMORY_PIN, { id, pid }),
	pinEdit: (id: string, pid: string) => resolve(ROUTES.MEMORY_PIN_EDIT, { id, pid }),
	words: (id: string, nid: string) => resolve(ROUTES.MEMORY_WORDS, { id, nid })
};
