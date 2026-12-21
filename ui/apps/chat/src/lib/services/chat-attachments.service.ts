/**
 * The files dropped or attached in ONE chat, each with the folder it was taken from (store/src/chatstore/chat_attachments.py). The path is the store's text for the screen:
 * already cleaned and shortened to ~/..., and null when the desktop app did not record one ("path not recorded"). Nothing here opens a file by it.
 */
import { num, text } from './json-fields';
import { STORE_URL } from './remote-db';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export interface ChatAttachment {
	name: string;
	/** the attachment kind the store keeps (IMAGE, PDF, TEXT, AUDIO, ...) */
	type: string;
	size: number;
	when: number;
	/** the message it is in, and its place among that message's attachments: how the viewer finds it */
	messageId: string;
	index: number;
	/** where it was taken from, as ~/... or a plain path; null when not recorded */
	origin: string | null;
	/** the name of the folder it was in; null when not recorded */
	folder: string | null;
}

/** What the row says about where the file came from, in plain words. */
export const NOT_RECORDED = 'Path not recorded';

export function whereText(file: ChatAttachment): string {
	return file.origin ?? NOT_RECORDED;
}

function attachmentOf(item: object): ChatAttachment | null {
	const name = text(item, 'name');
	const type = text(item, 'type');
	const messageId = text(item, 'messageId');

	if (name === undefined || type === undefined || messageId === undefined) return null;

	const origin = text(item, 'origin') ?? null;

	return {
		folder: origin === null ? null : (text(item, 'folder') ?? null),
		index: num(item, 'index'),
		messageId,
		name,
		origin,
		size: num(item, 'size'),
		type,
		when: num(item, 'when')
	};
}

/** Reads the store's answer without trusting it; a row with no name, type or message is left out. */
export function parseAttachments(body: object | null): ChatAttachment[] {
	const list =
		body === null ? undefined : Object.entries(body).find(([key]) => key === 'files')?.[1];

	if (!Array.isArray(list)) return [];

	return list.flatMap((item) =>
		typeof item === 'object' && item !== null ? (attachmentOf(item) ?? []) : []
	);
}

/** The attachments of one chat, newest first; null when the store did not answer (the view says so and offers Retry). */
export async function loadChatAttachments(chat: string): Promise<ChatAttachment[] | null> {
	try {
		const response = await fetch(`${STORE_URL}/api/chats/${encodeURIComponent(chat)}/attachments`, {
			headers: { [UI_TOKEN_HEADER]: await uiToken.get() },
			signal: AbortSignal.timeout(4000)
		});

		if (!response.ok) return null;

		return parseAttachments(await response.json().then((value: object | null) => value));
	} catch {
		return null;
	}
}
