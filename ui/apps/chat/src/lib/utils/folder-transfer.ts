/**
 * `/move <folder>` and `/copy <folder>`: switch the chat to another working folder and bring its files along.
 *
 * Which files: the ones this chat's own write_file and edit_file calls wrote inside the old folder (read from the
 * stored tool calls), or every file in the old folder with a trailing `all`. A chat that works in its own scratch
 * folder (`work/` in the chat's own folder) always carries everything in it. The store does the filesystem part safely
 * (store/src/chatstore/transfer.py): nothing is overwritten and nothing outside the old folder is touched.
 */
import { isInside, normalizePath } from './folder-scope';

const WRITING_TOOLS = new Set(['write_file', 'edit_file']);

interface StoredCall {
	function?: { name?: string; arguments?: string };
}

/** The files this chat wrote inside `folder`, as full paths, each once, in the order they were written. */
export function filesWrittenBy(
	messages: Array<{ toolCalls?: string }>,
	folder: string,
	home: string | null = null
): string[] {
	const files: string[] = [];

	for (const message of messages) {
		if (!message.toolCalls) continue;

		let calls: StoredCall[];

		try {
			calls = JSON.parse(message.toolCalls) as StoredCall[];
		} catch {
			continue;
		}

		for (const call of calls) {
			const name = call.function?.name ?? '';

			if (!WRITING_TOOLS.has(name)) continue;

			try {
				const path = (JSON.parse(call.function?.arguments || '{}') as { path?: unknown }).path;

				if (typeof path !== 'string' || !path.trim()) continue;

				const full = normalizePath(path, folder, home);

				if (isInside(full, folder) && !files.includes(full)) files.push(full);
			} catch {
				/* arguments that are not JSON */
			}
		}
	}

	return files;
}

/** `Github/my-project all` -> the name and whether to carry everything. */
export function parseTransferArgument(argument: string): { text: string; all: boolean } {
	const trimmed = argument.trim();
	const match = /^(.*?)\s+all$/i.exec(trimmed);

	return match ? { all: true, text: match[1].trim() } : { all: false, text: trimmed };
}

/** The toast text for the result of a transfer. */
export function describeTransfer(
	mode: 'move' | 'copy',
	target: string,
	done: string[],
	skipped: Array<{ file: string; reason: string }>
): string {
	const verb = mode === 'move' ? 'Moved' : 'Copied';
	const list = done.slice(0, 6).join(', ') + (done.length > 6 ? `, and ${done.length - 6} more` : '');
	const head = done.length ? `${verb} ${done.length} file${done.length === 1 ? '' : 's'} to ${target}: ${list}.` : `Switched to ${target}. No files to ${mode}.`;
	const left = skipped.length ? ` Left alone: ${skipped.slice(0, 3).map((s) => `${s.file} (${s.reason})`).join('; ')}.` : '';

	return head + left;
}
