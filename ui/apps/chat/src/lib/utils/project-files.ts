/** The words of a project's Files tab (store: workspace_files.py). One short line per file; the details are in the chat the file belongs to. */
import { formatFileSize } from './formatters';
import { agoText, projectLine } from './project-label';

const KINDS: Record<string, string> = { AUDIO: 'Audio', context: 'Text', IMAGE: 'Image', PDF: 'PDF', TEXT: 'Text', VIDEO: 'Video' };

export function fileKindWords(type: string, kind: 'attached' | 'made'): string {
	if (kind === 'made') return 'Made by Margin';

	return KINDS[type] ?? 'File';
}

/** "PDF · 2 KB · in Essay · 3 h ago" (a size of 0 is not known, so it is left out). */
export function fileLine(file: { kind: 'attached' | 'made'; type: string; size: number; chatName: string; when: number }, now = Date.now()): string {
	const parts = [fileKindWords(file.type, file.kind)];

	if (file.size > 0) parts.push(formatFileSize(file.size));

	parts.push(`in ${file.chatName || 'Untitled chat'}`, agoText(file.when, now));

	return parts.join(' · ');
}

/** The name a row shows: a file the model made lives under `work/…`; only its own name matters in a list. */
export function shownFileName(name: string): string {
	return name.split('/').filter(Boolean).pop() ?? name;
}

/** The page header's counts: "4 chats · 2 folders · 3 files" (a zero, or a count not read yet, is left out). */
export function filesLine(chats: number, folders: number, files: number | null): string {
	const base = projectLine(chats, folders);
	const noun = files === 1 ? 'file' : 'files';

	if (!files) return base;

	return base === 'No chats yet' ? `${files} ${noun}` : `${base} · ${files} ${noun}`;
}
