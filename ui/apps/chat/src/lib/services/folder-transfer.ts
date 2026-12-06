/** `/move` and `/copy`: finding a folder from a short name and carrying files, through the chat store. */
import { STORE_URL } from './remote-db';

async function post<T>(path: string, body: object): Promise<T> {
	const response = await fetch(`${STORE_URL}/api/folder/${path}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json' },
		method: 'POST'
	});
	const data = (await response.json().catch(() => ({}))) as T & { error?: string };

	if (!response.ok) throw new Error(data.error ?? `chat store said ${response.status}`);

	return data;
}

export async function findFolders(text: string): Promise<string[]> {
	return (await post<{ folders: string[] }>('find', { text })).folders;
}

export interface TransferResult {
	mode: 'move' | 'copy';
	done: string[];
	skipped: Array<{ file: string; reason: string }>;
	from: string;
	to: string;
}

export function transferFiles(args: {
	from: string;
	to: string;
	mode: 'move' | 'copy';
	files: string[];
	all: boolean;
}): Promise<TransferResult> {
	return post<TransferResult>('transfer', args);
}
