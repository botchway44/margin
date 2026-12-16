/**
 * The Files view of one chat: what THIS chat made, and (when the chat is in a project) what the project's other chats made. The store checks the
 * chat and keeps to the chat's own folder (store/src/chatstore/chat_artifacts.py); a file's `path` is `@chat/<chat>/<path in the folder>` and is
 * what a file tab keeps. A plain path still means the whole sandbox (the "All files" switch).
 */
import type { ArtifactRow } from './home.service';
import { STORE_URL } from './remote-db';

export interface ChatFile extends ArtifactRow {
	/** the path inside the chat's folder: what the person sees (never a machine path) */
	rel: string;
	/** a project file: the chat that made it */
	chatId?: string;
	chatName?: string;
}

export interface ChatFiles {
	/** the chat these were read for */
	chat: string;
	files: ChatFile[];
	project: { id: string; name: string; files: ChatFile[] } | null;
}

const KINDS = ['image', 'code', 'document', 'data', 'web', 'other'] as const;

function kindOf(value: string | undefined): ArtifactRow['kind'] {
	return KINDS.find((k) => k === value) ?? 'other';
}

function text(item: object, key: string): string | undefined {
	const value = Object.entries(item).find(([name]) => name === key)?.[1];

	return typeof value === 'string' ? value : undefined;
}

function num(item: object, key: string): number {
	const value = Object.entries(item).find(([name]) => name === key)?.[1];

	return typeof value === 'number' ? value : 0;
}

function rowOf(item: object): ChatFile | null {
	const path = text(item, 'path');
	const name = text(item, 'name');

	if (path === undefined || name === undefined) return null;

	return {
		chatId: text(item, 'chatId'),
		chatName: text(item, 'chatName'),
		kind: kindOf(text(item, 'kind')),
		modified: num(item, 'modified'),
		name,
		path,
		preview: text(item, 'preview') ?? '',
		rel: text(item, 'rel') ?? path,
		size: num(item, 'size')
	};
}

function rowsOf(list: object | null | undefined): ChatFile[] {
	if (!Array.isArray(list)) return [];

	return list.flatMap((item) => (typeof item === 'object' && item !== null ? (rowOf(item) ?? []) : []));
}

function field(body: object, key: string): object | null {
	const value = Object.entries(body).find(([name]) => name === key)?.[1];

	return typeof value === 'object' ? value : null;
}

/** Reads one chat's files; null when the store did not answer (the view says so and offers Retry). */
export async function loadChatFiles(chat: string): Promise<ChatFiles | null> {
	try {
		const response = await fetch(`${STORE_URL}/api/artifacts?chat=${encodeURIComponent(chat)}`, { signal: AbortSignal.timeout(4000) });

		if (!response.ok) return null;

		const body: object = await response.json().then((value: object | null) => value ?? {});

		const project = field(body, 'project');
		const projectName = project ? text(project, 'name') : undefined;
		const projectId = project ? text(project, 'id') : undefined;

		return {
			chat,
			files: rowsOf(field(body, 'files')),
			project: project && projectName !== undefined && projectId !== undefined ? { files: rowsOf(field(project, 'files')), id: projectId, name: projectName } : null
		};
	} catch {
		return null;
	}
}

const seen = new Map<string, ChatFile>();

/** Keeps the rows of the last read, by path, so a file selected in the panel can be compared with what it is now (ask-send.ts). */
export function rememberChatFiles(read: ChatFiles): void {
	for (const row of [...read.files, ...(read.project?.files ?? [])]) seen.set(row.path, row);
}

/** A chat file's row as last read, or undefined. */
export function seenChatFile(path: string): ChatFile | undefined {
	return seen.get(path);
}
