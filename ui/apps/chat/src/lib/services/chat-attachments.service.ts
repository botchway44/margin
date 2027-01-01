/**
 * The files dropped or attached in ONE chat, each with the folder it was taken from (store/src/chatstore/chat_attachments.py). The path is the store's text for the screen:
 * already cleaned and shortened to ~/..., and null when the desktop app did not record one ("path not recorded"). Nothing here opens a file by it.
 */
import type { ChatFile } from './chat-files.service';
import { num, text } from './json-fields';
import { tokenFetch } from './page-fetch';
import { STORE_URL } from './remote-db';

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
		const response = await tokenFetch(`${STORE_URL}/api/chats/${encodeURIComponent(chat)}/attachments`, AbortSignal.timeout(4000));

		if (!response.ok) return null;

		return parseAttachments(await response.json().then((value: object | null) => value));
	} catch {
		return null;
	}
}

// ---- a file dropped into the chat opens in the viewers as the tab `@drop/<chat>/<messageId>/<index>`: its bytes are read from the message by the store, never from the recorded path

export interface DropRef {
	chat: string;
	messageId: string;
	index: number;
}

const DROP_ID = /^@drop\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{1,100})\/(\d{1,4})$/;

export const isDropId = (id: string): boolean => id.startsWith('@drop/');

export function dropId(chat: string, messageId: string, index: number): string {
	return `@drop/${chat}/${messageId}/${index}`;
}

/** `@drop/<chat>/<messageId>/<index>` taken apart, or null (anything of another shape: ids are checked as the store checks them). */
export function parseDropId(id: string): DropRef | null {
	const match = DROP_ID.exec(id);

	return match ? { chat: match[1], index: Number(match[3]), messageId: match[2] } : null;
}

export function dropFileUrl(ref: DropRef): string {
	return `${STORE_URL}/api/chats/${encodeURIComponent(ref.chat)}/attachments/${encodeURIComponent(ref.messageId)}/${ref.index}`;
}

/** The bytes of a dropped file: the answer as the store gave it. Throws when the id is not a dropped file's. */
export function fetchDropFile(id: string, signal: AbortSignal): Promise<Response> {
	const ref = parseDropId(id);

	return ref === null ? Promise.reject(new Error('not a file dropped into a chat')) : tokenFetch(dropFileUrl(ref), signal);
}

const KINDS: [ChatFile['kind'], string[]][] = [
	['image', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg']],
	['code', ['py', 'js', 'ts', 'tsx', 'jsx', 'sh', 'go', 'rs', 'c', 'cpp', 'h', 'java', 'rb', 'swift', 'sql', 'css']],
	['document', ['md', 'txt', 'rst', 'pdf', 'docx', 'log']],
	['data', ['csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'xml']],
	['web', ['html', 'htm']]
];

/** The row a viewer needs for a dropped file (the viewer is chosen by the name and this kind, as for any other file). */
export function dropRow(chat: string, file: ChatAttachment): ChatFile {
	const ext = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
	const found = KINDS.find(([, list]) => list.includes(ext))?.[0];

	return {
		kind: file.type === 'IMAGE' ? 'image' : (found ?? 'other'),
		modified: file.when,
		name: file.name,
		path: dropId(chat, file.messageId, file.index),
		preview: '',
		rel: file.origin ?? file.name,
		size: file.size
	};
}

/** The row of a dropped-file tab: null when that message or file is not in this chat any more; undefined when the store did not answer. */
export async function locateDropFile(id: string): Promise<ChatFile | null | undefined> {
	const ref = parseDropId(id);

	if (ref === null) return null;

	const all = await loadChatAttachments(ref.chat);

	if (all === null) return undefined;

	const found = all.find((f) => f.messageId === ref.messageId && f.index === ref.index);

	return found ? dropRow(ref.chat, found) : null;
}
