/**
 * browser_upload: the chat store finds the file first (store/src/chatstore/browser_upload.py). It is the one that decides which file may leave: only a plain file inside
 * this chat's work folder. What it answers goes to the desktop app, which checks the file is still exactly that one just before it attaches it.
 */
import { STORE_URL } from './remote-db';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export interface UploadFile {
	ino: number;
	name: string;
	path: string;
	size: number;
}

/** The file, or the sentence the store gave for refusing it (always readable by the model). */
export async function findUploadFile(conversationId: string | null, file: string, signal?: AbortSignal): Promise<{ file: UploadFile } | { refused: string }> {
	if (!conversationId) return { refused: 'browser_upload needs a chat: it sends a file of this chat\'s work folder.' };

	try {
		const response = await fetch(`${STORE_URL}/api/chats/${encodeURIComponent(conversationId)}/browser-upload`, {
			body: JSON.stringify({ file }),
			headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get(signal) },
			method: 'POST',
			signal
		});
		const data: { ino?: unknown; name?: unknown; ok?: unknown; path?: unknown; refused?: unknown; size?: unknown } = await response.json().catch(() => ({}));

		if (response.ok && data.ok === true && typeof data.path === 'string' && typeof data.ino === 'number' && typeof data.size === 'number' && typeof data.name === 'string') {
			return { file: { ino: data.ino, name: data.name, path: data.path, size: data.size } };
		}

		return { refused: typeof data.refused === 'string' ? data.refused : 'The chat store would not hand over that file, so nothing was sent.' };
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { refused: 'The chat store could not be asked about that file, so nothing was sent.' };
	}
}
