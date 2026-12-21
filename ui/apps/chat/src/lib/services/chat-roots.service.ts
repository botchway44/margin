/**
 * The folders a chat works in, for the Files panel (store: store/src/chatstore/chat_roots.py, C-497). Three routes, all the page's (the page token, `x-margin-ui`):
 *
 *   loadChatRoots(chat)                    GET /api/artifacts/roots     "Made in this chat" first, then the attached folders and the chat's own cwd
 *   loadRootDir(chat, key, path)           GET /api/artifacts/rootdir   one level of an attached folder
 *   rootFileUrl / fetchRootFile            GET /api/artifacts/rootfile  the bytes of one file, exactly as a chat's own file is served
 *
 * A file of an attached folder is a tab with the id `@root/<chat>/<key>/<rel>` (`parseRootId`). The page never holds a machine path: `key` is the store's own name for the folder.
 * A key the store no longer knows (the folder was taken off the project, another chat's key) answers 404: `'gone'`, which the views say as "this folder is not attached any more".
 * Every answer is narrowed field by field (no casts).
 */
import { type ChatDir, fileOf, locateFile, parseChatDir } from './chat-dir.service';
import type { ChatFile } from './chat-files.service';
import { field, flag, text } from './json-fields';
import { STORE_URL } from './remote-db';
import { keyOk, rootPathOk } from '#lib/utils/files-path.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);
const CALL_MS = 4000;

/** the most the store serves of one file of an attached folder (store artifacts.MAX_SERVE: a larger file answers 404) */
export const ROOT_FILE_MAX = 10 * 1024 * 1024;

export interface RootRow {
	/** the store's name for the folder; `chat` is "Made in this chat"; empty: the folder is gone and there is no way in */
	key: string;
	label: string;
	/** how the person would write it (`~/...`), empty for "Made in this chat" */
	path: string;
	access: string;
	attached: boolean;
	isCwd: boolean;
	/** `ok`, or why the folder cannot be opened (the store's folderstate words) */
	status: string;
	own: boolean;
}

export interface ChatRoots {
	chat: string;
	roots: RootRow[];
	/** folders the model is not given either (the whole disk, the home folder, Margin's own data) */
	leftOut: { count: number; reasons: string[] };
}

export interface RootRef {
	chat: string;
	key: string;
	rel: string;
}

/** `@root/<chat>/<key>/<rel>` taken apart, or null (not a root id, a chat piece that is not a chat id (A-Z a-z 0-9 _ -, at most 80), a key that is not 16 hex characters, a path the store would refuse). A folder id has no `rel`; a file id needs one. */
export function parseRootId(id: string): RootRef | null {
	const match = /^@root\/([A-Za-z0-9_-]{1,80})\/([^/]+)(?:\/(.*))?$/.exec(id);

	if (!match) return null;

	const [, chat, key, rel = ''] = match;

	return keyOk(key) && rootPathOk(rel) ? { chat, key, rel } : null;
}

export const isRootId = (id: string): boolean => id.startsWith('@root/');

export function rootId(chat: string, key: string, rel: string): string {
	return rel === '' ? `@root/${chat}/${key}` : `@root/${chat}/${key}/${rel}`;
}

/** A call carrying the page token; a store that was restarted answers 403 to the old one, so the token is asked for again, once. */
export async function tokenFetch(url: string, signal: AbortSignal): Promise<Response> {
	const call = async () => fetch(url, { headers: { [UI_TOKEN_HEADER]: await uiToken.get(signal) }, signal });
	const first = await call();

	if (first.status !== 403) return first;

	uiToken.reset();

	return call();
}

export function rootFileUrl(ref: RootRef): string {
	return `${STORE_URL}/api/artifacts/rootfile?chat=${encodeURIComponent(ref.chat)}&root=${encodeURIComponent(ref.key)}&path=${encodeURIComponent(ref.rel)}`;
}

/** The bytes of a file of an attached folder: the answer as the store gave it (the caller reads `ok` and the body). Throws when the id is not a file id. */
export function fetchRootFile(id: string, signal: AbortSignal): Promise<Response> {
	const ref = parseRootId(id);

	if (ref === null || ref.rel === '') return Promise.reject(new Error('not a file of an attached folder'));

	return tokenFetch(rootFileUrl(ref), signal);
}

function rowOf(item: object): RootRow | null {
	const label = text(item, 'label');
	const key = text(item, 'key');

	if (label === undefined || key === undefined) return null;

	return { access: text(item, 'access') ?? 'ask', attached: flag(item, 'attached'), isCwd: flag(item, 'isCwd'), key, label, own: flag(item, 'own'), path: text(item, 'path') ?? '', status: text(item, 'status') ?? 'ok' };
}

export function parseRoots(chat: string, body: object): ChatRoots {
	const list = Object.entries(body).find(([name]) => name === 'roots')?.[1];
	const roots = Array.isArray(list) ? list.flatMap((item) => (typeof item === 'object' && item !== null ? (rowOf(item) ?? []) : [])) : [];
	const left = field(body, 'leftOut');
	const why = left === null ? undefined : Object.entries(left).find(([name]) => name === 'reasons')?.[1];
	const count = left === null ? 0 : Object.entries(left).find(([name]) => name === 'count')?.[1];

	return { chat, leftOut: { count: typeof count === 'number' ? count : 0, reasons: Array.isArray(why) ? why.filter((r): r is string => typeof r === 'string') : [] }, roots };
}

async function json(response: Response): Promise<object | null> {
	const body: object | null = await response.json();

	return body === null || typeof body !== 'object' ? null : body;
}

/** Reads the chat's folders; null when the store did not answer (the view says so and offers Retry). */
export async function loadChatRoots(chat: string): Promise<ChatRoots | null> {
	try {
		const response = await tokenFetch(`${STORE_URL}/api/artifacts/roots?chat=${encodeURIComponent(chat)}`, AbortSignal.timeout(CALL_MS));

		if (!response.ok) return null;

		const body = await json(response);

		return body === null ? null : parseRoots(chat, body);
	} catch {
		return null;
	}
}

/** Reads one level of an attached folder. `'gone'`: no such folder (a 404: the key is not attached to this chat now, or the folder is not there); `'refused'`: a path the store will not take (400); null: no answer. */
export async function loadRootDir(chat: string, key: string, path: string): Promise<ChatDir | 'gone' | 'refused' | null> {
	try {
		const query = `chat=${encodeURIComponent(chat)}&root=${encodeURIComponent(key)}&path=${encodeURIComponent(path)}`;
		const response = await tokenFetch(`${STORE_URL}/api/artifacts/rootdir?${query}`, AbortSignal.timeout(CALL_MS));

		if (response.status === 404) return 'gone';

		if (response.status === 400) return 'refused';

		if (!response.ok) return null;

		const body = await json(response);

		return body === null ? null : parseChatDir(chat, body);
	} catch {
		return null;
	}
}

/**
 * The row of an open file tab of an attached folder (found in its own folder; every entry is listed). null: the file is gone; `'detached'`: the folder is not attached to this chat any more
 * (no such key); undefined: the store did not answer.
 */
export async function locateRootFile(id: string): Promise<ChatFile | null | 'detached' | undefined> {
	const ref = parseRootId(id);

	if (ref === null || ref.rel === '') return null;

	const at = ref.rel.lastIndexOf('/');
	const read = await loadRootDir(ref.chat, ref.key, at === -1 ? '' : ref.rel.slice(0, at));

	if (read === null) return undefined;

	if (read === 'refused') return null;

	if (read === 'gone') {
		// the folder of the file is missing: is the attached folder itself still there? the top level answers for that
		const top = at === -1 ? 'gone' : await loadRootDir(ref.chat, ref.key, '');

		return top === null ? undefined : top === 'gone' ? 'detached' : null;
	}

	const found = read.entries.find((e) => e.kind === 'file' && e.open === id);

	return found ? fileOf(found) : null;
}

/** The row of any open file tab that the lists do not hold: a chat's file (`@chat/...`) or a file of an attached folder (`@root/...`). The one place a tab id is resolved. */
export function locateAnyFile(id: string): Promise<ChatFile | null | 'detached' | undefined> {
	return isRootId(id) ? locateRootFile(id) : locateFile(id);
}
