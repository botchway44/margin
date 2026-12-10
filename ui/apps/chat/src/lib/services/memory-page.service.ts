/** The Memory page's data (chat store, memory_page.py): your own notes, the chats with their counts, one chat, one stored part, the exact words, and the one editor. */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

import type { Page } from '#lib/utils/infinite-list.svelte.ts';

export type NoteKey = 'rules' | 'progress' | 'notes' | 'notebook';

/** One thing that is remembered: a title and one short line. */
export interface MemoryNoteRow {
	key: NoteKey;
	title: string;
	line: string;
	empty: boolean;
	editable: boolean;
	modified: number;
}

export interface MemoryJobRow {
	id: string;
	name: string;
	line: string;
}

export interface MemoryAbout {
	notes: MemoryNoteRow[];
	jobs: MemoryJobRow[];
}

export interface MemoryChatRow {
	id: string;
	/** null once the chat was deleted: what it remembered is still here */
	name: string | null;
	notes: number;
	parts: number;
	modified: number;
}

/** A stored part of a chat: one compaction (`leaf`), or a group of the oldest ones. */
export interface MemoryPart {
	id: string;
	kind: 'leaf' | 'group';
	title: string;
	from: number;
	to: number;
	decisions: number;
	actions: number;
	/** how many parts a group holds */
	parts: number;
}

export interface MemoryChat {
	id: string;
	name: string | null;
	remembered: MemoryNoteRow[];
	parts: MemoryPart[];
}

export interface MemoryText {
	scope: 'me' | 'chat';
	key: NoteKey;
	title: string;
	text: string;
	truncated: boolean;
	editable: boolean;
	/** what the editor sends back so a note that changed meanwhile is not overwritten */
	version: string;
	limit: number;
	/** why a note that should be yours to edit is not: too long to edit here, or not plain text. null when nothing is wrong */
	reason: string | null;
	chatName: string | null;
}

export interface MemoryPartPage extends MemoryPart {
	text: string;
	words: { name: string; bytes: number } | null;
	chatName: string | null;
}

export interface MemoryWordsPage {
	text: string;
	offset: number;
	next: number | null;
	/** bytes of the file (at most what the store serves) */
	total: number;
	/** the file is longer than the store serves: this is not all of it */
	cut: boolean;
	chatName: string | null;
}

async function read<T>(path: string, params: Record<string, string>): Promise<T> {
	const response = await storeFetch(
		`${STORE_URL}/api/memory/${path}?${new URLSearchParams(params)}`
	);

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as T;
}

export const getAbout = () => read<MemoryAbout>('about', {});

export async function chatsPage(cursor: string | null, limit = 50): Promise<Page<MemoryChatRow>> {
	const answer = await read<{
		items: MemoryChatRow[];
		nextCursor: string | null;
		hasMore: boolean;
	}>('chats', { limit: String(limit), ...(cursor ? { cursor } : {}) });

	return { hasMore: answer.hasMore, items: answer.items, nextCursor: answer.nextCursor };
}

export const getChat = (conv: string) => read<MemoryChat>('chat', { conv });
export const getText = (scope: 'me' | 'chat', key: NoteKey, conv = '') =>
	read<MemoryText>('text', { conv, key, scope });
export const getPart = (conv: string, id: string) => read<MemoryPartPage>('part', { conv, id });

export async function wordsPage(
	conv: string,
	id: string,
	cursor: string | null
): Promise<Page<MemoryWordsPage>> {
	const answer = await read<MemoryWordsPage>('words', { conv, id, offset: cursor ?? '0' });

	return {
		hasMore: answer.next !== null,
		items: [answer],
		nextCursor: answer.next === null ? null : String(answer.next)
	};
}

/** Saves one of your own notes. Throws with the store's words when the note changed meanwhile (409) or is too long. */
export async function saveMeNote(
	key: 'rules' | 'progress',
	text: string,
	base: string
): Promise<{ version: string; chars: number }> {
	const response = await storeFetch(`${STORE_URL}/api/memory/me-note`, {
		body: JSON.stringify({ base, key, text }),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get() },
		method: 'POST'
	});

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as { version: string; chars: number };
}

/** One file the model made in a chat's working folder. `saved` earlier versions are kept besides the file itself (the latest). */
export interface MemoryWorkFile {
	path: string;
	/** false once the file was deleted from the folder: its earlier versions are still kept */
	present: boolean;
	size: number;
	modified: number;
	saved: number;
}

export interface MemoryFiles {
	files: MemoryWorkFile[];
	more: boolean;
	chatName: string | null;
}

export interface MemoryFileVersion {
	number: number;
	size: number;
	time: number;
	/** moved to archive/ after the 50th newer one; still whole */
	archived: boolean;
	/** the tool call that replaced it */
	call: string;
}

export interface MemoryFilePage {
	path: string;
	present: boolean;
	size: number;
	modified: number;
	/** the number the file itself would have as a version (one more than the newest saved) */
	latest: number;
	/** newest first */
	versions: MemoryFileVersion[];
	chatName: string | null;
}

export interface MemoryVersionPage {
	path: string;
	/** null: the file as it is now */
	number: number | null;
	text: string;
	binary: boolean;
	cut: boolean;
	size: number;
	time: number;
	chatName: string | null;
}

export const getFiles = (conv: string) => read<MemoryFiles>('files', { conv });
export const getFile = (conv: string, path: string) => read<MemoryFilePage>('file', { conv, path });
export const getVersion = (conv: string, path: string, n: number | 'latest') =>
	read<MemoryVersionPage>('version', { conv, n: String(n), path });
