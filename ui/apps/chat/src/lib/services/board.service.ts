/**
 * A chat's whiteboard, kept by the chat store as `board.excalidraw` in the chat's folder (store/src/chatstore/board.py, docs/plans/chat-whiteboard.md):
 *
 *   readBoard(chat)            GET /api/chats/<chat>/board           the saved scene as text, or none, or none because the file was damaged and put aside
 *   writeBoard(chat, text)     PUT /api/chats/<chat>/board           the whole scene (the write carries the page token, `x-margin-ui`)
 *   exportBoard(chat, kind, b) PUT /api/chats/<chat>/board/export/K  a PNG, SVG or JSON saved as a file in the chat's files (the Files list)
 *
 * The scene is Excalidraw's own JSON, kept as text here: only the lazy board chunk reads it, so the rest of the app never loads Excalidraw.
 */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export type BoardKind = 'json' | 'png' | 'svg';

export interface BoardRead {
	/** the saved scene, or null when the chat has no board (yet) */
	text: string | null;
	/** the file was there but could not be used: it was put aside as board.excalidraw.bad and the chat starts with an empty board */
	setAside: boolean;
}

/** how long a call to the store may take before it is given up (a board call that hangs would hold every other call of that chat) */
const CALL_MS = 10_000;
const EXPORT_MS = 60_000;
const route = (chat: string) => `${STORE_URL}/api/chats/${encodeURIComponent(chat)}/board`;

export async function readBoard(chat: string): Promise<BoardRead> {
	const response = await storeFetch(route(chat), { signal: AbortSignal.timeout(CALL_MS) });

	if (!response.ok) throw await storeFailure(response);

	const body: { exists?: boolean; setAside?: boolean; text?: string } = await response.json();

	return {
		setAside: body.setAside === true,
		text: body.exists === true && typeof body.text === 'string' ? body.text : null
	};
}

async function put(
	url: string,
	body: Blob | string,
	type: string,
	keepalive: boolean,
	retried = false,
	ms = CALL_MS
): Promise<{ name?: string }> {
	const response = await storeFetch(url, {
		body,
		headers: { 'content-type': type, [UI_TOKEN_HEADER]: await uiToken.get() },
		keepalive,
		method: 'PUT',
		signal: AbortSignal.timeout(ms)
	});

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store was restarted: it has a new page token

		return put(url, body, type, keepalive, true, ms);
	}

	if (!response.ok) throw await storeFailure(response);

	const answer: { name?: string } = await response.json();

	return answer;
}

/** A browser lets a request outlive the page only up to 64 KB (keepalive); a bigger scene is sent the ordinary way. */
const KEEPALIVE_MAX = 60_000;

/** Saves the scene. `leaving`: the page is closing, so the request is sent so that it can finish after the page is gone (when it is small enough). */
export async function writeBoard(
	chat: string,
	text: string,
	leaving = false,
	keepOld = false
): Promise<void> {
	// `keepOld`: the board could not open the file that is there, so the store keeps a copy (board.excalidraw.bad) before this first save replaces it
	await put(
		keepOld ? `${route(chat)}?keep=1` : route(chat),
		text,
		'application/json',
		leaving && text.length < KEEPALIVE_MAX
	);
}

/** Saves a PNG, SVG or JSON export as a file in the chat's files; returns the new file's name (board-<date>-<time>.png, .svg or .json). */
export async function exportBoard(chat: string, kind: BoardKind, data: Blob): Promise<string> {
	const answer = await put(
		`${route(chat)}/export/${kind}`,
		data,
		'application/octet-stream',
		false,
		false,
		EXPORT_MS
	);

	return answer.name ?? `board.${kind}`;
}
