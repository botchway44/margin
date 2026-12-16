/**
 * One folder of a chat, for the Files browser (store: GET /api/artifacts/dir, store/src/chatstore/chat_dir.py). Rows are folders first, then files; a
 * file's `open` is `@chat/<chat>/<path>`, the id a file tab keeps. The answer is narrowed field by field (no casts): a row without a name or an
 * open id is dropped, never half shown.
 */
import type { ChatFile } from './chat-files.service';
import type { ArtifactRow } from './home.service';
import { flag, num, text } from './json-fields';
import { STORE_URL } from './remote-db';

export interface DirEntry {
	name: string;
	kind: 'dir' | 'file';
	/** what the file is (picks the icon); `other` for a folder */
	type: ArtifactRow['kind'];
	size: number;
	modified: number;
	/** the path inside the chat's folder */
	rel: string;
	/** `@chat/<chat>/<rel>` */
	open: string;
}

export interface ChatDir {
	chat: string;
	path: string;
	entries: DirEntry[];
	/** rows past the cap that are not shown */
	more: number;
	/** the folder held so many entries that even the count stopped */
	moreAtLeast: boolean;
	/** how many package-noise entries were left out (shown by the Show hidden switch) */
	hiddenCount: number;
	/** the chat's folder holds files of its own at the top ("Earlier files") */
	older: boolean;
}

const TYPES = ['image', 'code', 'document', 'data', 'web', 'other'] as const;

function typeOf(value: string | undefined): ArtifactRow['kind'] {
	return TYPES.find((t) => t === value) ?? 'other';
}

function entryOf(item: object): DirEntry | null {
	const name = text(item, 'name');
	const rel = text(item, 'rel');
	const open = text(item, 'open');
	const kind = text(item, 'kind');

	if (name === undefined || rel === undefined || open === undefined || (kind !== 'dir' && kind !== 'file')) return null;

	return { kind, modified: num(item, 'modified'), name, open, rel, size: num(item, 'size'), type: kind === 'dir' ? 'other' : typeOf(text(item, 'type')) };
}

export function parseChatDir(chat: string, body: object): ChatDir {
	const list = Object.entries(body).find(([name]) => name === 'entries')?.[1];
	const entries = Array.isArray(list) ? list.flatMap((item) => (typeof item === 'object' && item !== null ? (entryOf(item) ?? []) : [])) : [];

	return { chat, entries, hiddenCount: Math.max(0, Math.round(num(body, 'hiddenCount'))), more: Math.max(0, Math.round(num(body, 'more'))), moreAtLeast: flag(body, 'moreAtLeast'), older: flag(body, 'older'), path: text(body, 'path') ?? '' };
}

/** Reads one folder. `'gone'` when the folder is not there (any more); `'refused'` when the store says it is not a folder of the chat at all (a 400: a remembered path it will not take); null when the store did not answer (the view says so and offers Retry). */
export async function loadChatDir(chat: string, path: string, hidden: boolean): Promise<ChatDir | 'gone' | 'refused' | null> {
	try {
		const query = `chat=${encodeURIComponent(chat)}&path=${encodeURIComponent(path)}&hidden=${hidden ? 1 : 0}`;
		const response = await fetch(`${STORE_URL}/api/artifacts/dir?${query}`, { signal: AbortSignal.timeout(4000) });

		if (response.status === 404) return 'gone';

		if (response.status === 400) return 'refused';

		if (!response.ok) return null;

		const body: object | null = await response.json();

		return body === null || typeof body !== 'object' ? null : parseChatDir(chat, body);
	} catch {
		return null;
	}
}

/** A file row of the folder as the viewer and the Files rows know it (path `@chat/<chat>/<rel>`). */
export function fileOf(entry: DirEntry): ChatFile {
	return { kind: entry.type, modified: entry.modified, name: entry.name, path: entry.open, preview: '', rel: entry.rel, size: entry.size };
}

/**
 * The row of an open file tab (`@chat/<chat>/<rel>`) that the Recent list does not hold (older than its 60 newest, or deeper than it looks): found in its own folder, noise
 * included (a file the person opened is opened whatever it is). null: the file or its folder is gone; undefined: the store did not answer.
 */
export async function locateFile(path: string): Promise<ChatFile | null | undefined> {
	const match = /^@chat\/([^/]+)\/(.+)$/.exec(path);

	if (!match) return null;

	const [, chat, rel] = match;
	const at = rel.lastIndexOf('/');
	const read = await loadChatDir(chat, at === -1 ? '' : rel.slice(0, at), true);

	if (read === 'gone' || read === 'refused') return null;

	if (read === null) return undefined;

	const found = read.entries.find((e) => e.kind === 'file' && e.open === path);

	return found ? fileOf(found) : null;
}
