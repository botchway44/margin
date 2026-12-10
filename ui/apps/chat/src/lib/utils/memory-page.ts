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

/** "12 KB": a file's size in the one short form the Files screens use. */
export function sizeText(bytes: number): string {
	if (bytes < 1000) return `${bytes} B`;

	if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;

	return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** "3 versions" / "Only one version": the line under a work file. */
export function fileLine(row: {
	saved: number;
	size: number;
	modified: number;
	present: boolean;
}): string {
	const versions =
		row.saved === 0 ? 'Only one version' : count(row.saved + (row.present ? 1 : 0), 'version');

	return [
		versions,
		row.present ? sizeText(row.size) : 'Deleted from the folder',
		whenText(row.modified)
	]
		.filter(Boolean)
		.join(' · ');
}

/** "3 files": the one line of the row that opens the Files page. */
export const filesLine = (rows: readonly unknown[]) => count(rows.length, 'file');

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
/** A work file's name as route parts: each part encoded, so a name with # ? % or spaces survives the address. */
const asRoute = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export const memoryLinks = {
	about: (key: string) => resolve(ROUTES.MEMORY_ABOUT, { key }),
	chat: (id: string) => resolve(ROUTES.MEMORY_CHAT, { id }),
	file: (id: string, path: string) => resolve(ROUTES.MEMORY_FILE, { id, path: asRoute(path) }),
	files: (id: string) => resolve(ROUTES.MEMORY_FILES, { id }),
	learned: () => resolve(ROUTES.MEMORY_LEARNED),
	learnedLine: (id: string) => resolve(ROUTES.MEMORY_LEARNED_LINE, { id }),
	learnedLines: () => resolve(ROUTES.MEMORY_LEARNED_LINES),
	list: () => resolve(ROUTES.MEMORY),
	node: (id: string, nid: string) => resolve(ROUTES.MEMORY_NODE, { id, nid }),
	note: (id: string, key: NoteKey) => resolve(ROUTES.MEMORY_NOTE, { id, key }),
	olderPins: (id: string) => resolve(ROUTES.MEMORY_OLDER_PINS, { id }),
	pin: (id: string, pid: string) => resolve(ROUTES.MEMORY_PIN, { id, pid }),
	pinEdit: (id: string, pid: string) => resolve(ROUTES.MEMORY_PIN_EDIT, { id, pid }),
	/** `fromScheduled`: the person came from the built-in job's page, so the answer returns there */
	proposal: (run: string, pid: string, fromScheduled = false) =>
		`${resolve(ROUTES.MEMORY_PROPOSAL, { pid, run })}${fromScheduled ? '?from=scheduled' : ''}`,
	version: (id: string, n: number | 'latest', path: string) =>
		resolve(ROUTES.MEMORY_VERSION, { id, n: String(n), path: asRoute(path) }),
	words: (id: string, nid: string) => resolve(ROUTES.MEMORY_WORDS, { id, nid })
};
