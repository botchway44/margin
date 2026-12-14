/** The words of a project's Files tab (store: workspace_files.py). The same line for every file, attached or made; the details are in the chat the file belongs to. */
import { getFileTypeLabel } from './file-preview';
import { getFileTypeCategoryByExtension } from './file-type';
import { agoText, projectLine } from './project-label';
import { FileTypeCategory } from '#lib/enums/index.ts';

export type FileIconKey = 'audio' | 'code' | 'csv' | 'file' | 'image' | 'pdf' | 'sheet' | 'text' | 'video';

const PLAIN = new Set(['txt', 'md', 'adoc', 'log', 'doc', 'docx', 'rtf']);
const SHEETS = new Set(['xls', 'xlsx', 'ods']);
const MEDIA: Record<string, { icon: FileIconKey; word: string }> = {
	AUDIO: { icon: 'audio', word: 'Audio' },
	IMAGE: { icon: 'image', word: 'Image' },
	PDF: { icon: 'pdf', word: 'PDF' },
	VIDEO: { icon: 'video', word: 'Video' }
};
const BY_TYPE: Record<string, { icon: FileIconKey; word: string }> = { ...MEDIA, context: { icon: 'text', word: 'Text' }, TEXT: { icon: 'text', word: 'Text' } };

/** The icon and kind word of a file, chosen by its extension (the app's own file-type helpers); a name with none uses the attachment type. */
export function fileKind(file: { name: string; type: string }): { icon: FileIconKey; word: string } {
	const name = shownFileName(file.name);
	const ext = name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';
	const category = ext ? getFileTypeCategoryByExtension(name) : null;

	if (category === FileTypeCategory.IMAGE) return MEDIA.IMAGE;

	if (category === FileTypeCategory.AUDIO) return MEDIA.AUDIO;

	if (category === FileTypeCategory.PDF) return MEDIA.PDF;

	if (['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v'].includes(ext)) return MEDIA.VIDEO;

	if (SHEETS.has(ext)) return { icon: 'sheet', word: getFileTypeLabel(name) };

	if (ext === 'csv') return { icon: 'csv', word: 'CSV' };

	if (PLAIN.has(ext)) return { icon: 'text', word: getFileTypeLabel(name) };

	if (category === FileTypeCategory.TEXT) return { icon: 'code', word: getFileTypeLabel(name) };

	return BY_TYPE[file.type] ?? { icon: 'file', word: ext ? getFileTypeLabel(name) : 'File' };
}

/** "332.1 KB", "1.8 KB", "1 byte", "900 bytes", and "Empty" for nothing: one decimal at most. */
export function sizeWords(bytes: number): string {
	if (bytes <= 0) return 'Empty';

	if (bytes < 1024) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;

	const units = ['KB', 'MB', 'GB'];

	let value = bytes / 1024;
	let unit = 0;

	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}

	return `${parseFloat(value.toFixed(1))} ${units[unit]}`;
}

/**
 * The second line of a row, in three pieces so the chat name can be the part that is cut at a narrow width and the kind, size and time never are:
 * `<lead>` "PDF · 2 KB · ", `<chat>`, `<tail>` " · 3 h ago". `origin` ("Attached", "Made", "Downloaded" or "Not opened") is the small chip, the same shape for every kind; a download's lead also says where it came from ("CSV · 12 KB · from docs.example.com · ").
 */
export function fileParts(file: { kind: 'attached' | 'made'; name: string; type: string; size: number; chatName: string; when: number; host?: string; notOpened?: boolean }, now = Date.now()) {
	const from = file.kind === 'made' && file.host ? ` from ${file.host}` : '';
	const origin = from ? (file.notOpened ? 'Not opened' : 'Downloaded') : file.kind === 'made' ? 'Made' : 'Attached';
	const hints: Record<string, string> = {
		Attached: 'Attached to a message in this chat',
		Downloaded: `Downloaded${from} by the browser in this chat`,
		Made: 'Made by Margin in this chat',
		'Not opened': `Downloaded${from} and left alone: Margin never opens or runs a download`
	};

	return {
		chat: file.chatName || 'Untitled chat',
		hint: hints[origin],
		lead: `${fileKind(file).word} · ${sizeWords(file.size)} · ${from && file.notOpened ? 'not opened · ' : ''}${from ? `${from.trim()} · ` : ''}`,
		origin,
		tail: ` · ${agoText(file.when, now)}`
	};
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
