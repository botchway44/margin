/**
 * A text copy of a downloaded PDF, made by the page with pdf.js and kept by the store next to the file (C-359, docs/plans/browser-downloads.md point 8).
 * Runs after a browser call that downloaded a PDF, before the model is told: the model's line then names the copy. A PDF that cannot be read, is too big, or
 * that the store will not take gets a plain sentence instead (never an error shown to nobody). The PDF is opened with the hardened options (utils/pdf-options.ts).
 */
import { STORE_URL } from './remote-db';
import { ToolsService } from './tools.service';
import { RESP_TYPE_BASE64 } from '#lib/constants/index.ts';
import { BuiltInTool } from '#lib/enums/index.ts';
import type { DownloadNote } from '#lib/utils/browser-downloads.ts';
import { hardenedPdfOptions } from '#lib/utils/pdf-options.ts';
import { loadPdfjs } from '#lib/utils/pdf-processing.ts';
import { pdfTextCopy } from '#lib/utils/pdf-text-copy.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const MAX_PDF_BYTES = 25_000_000;
const MAX_MS = 30_000;
const uiToken = createUiToken(STORE_URL);

function bytesOf(base64: string): Uint8Array {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);

	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

	return bytes;
}

async function copyOne(note: DownloadNote, conversationId: string, signal?: AbortSignal): Promise<void> {
	if (!note.abs || !note.name) return;

	if ((note.size ?? 0) > MAX_PDF_BYTES) {
		note.note = 'no text copy: the PDF is over 25 MB';

		return;
	}

	const raw = await ToolsService.executeToolRaw(BuiltInTool.SERVER_READ_FILE, { path: note.abs }, signal, undefined, RESP_TYPE_BASE64);
	const base64 = typeof raw.base64 === 'string' ? raw.base64 : '';

	if (!base64) {
		note.note = 'no text copy: the PDF could not be read';

		return;
	}

	const pdfjs = await loadPdfjs();
	const text = await pdfTextCopy(await pdfjs.getDocument(hardenedPdfOptions(bytesOf(base64))).promise, note.name, note.size ?? 0);
	const response = await fetch(`${STORE_URL}/api/chats/${encodeURIComponent(conversationId)}/browser-downloads/text`, {
		body: JSON.stringify({ name: note.name, text }),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get(signal) },
		method: 'POST',
		signal
	});
	const answer: { ok?: boolean; path?: string; refused?: string } = await response.json().catch(() => ({}));

	if (response.status === 403) uiToken.reset();

	if (answer.ok && answer.path) note.textCopy = answer.path;
	else note.note = answer.refused ?? 'no text copy: the store would not keep it';
}

/** Adds `textCopy` (or a `note` saying why not) to each saved PDF of `notes`. Never throws: a PDF without a copy is still a saved PDF. */
export async function addPdfTextCopies(notes: DownloadNote[] | undefined, conversationId: string | null, signal?: AbortSignal): Promise<void> {
	if (!conversationId) return;

	for (const note of notes ?? []) {
		if (!note.ok || note.type !== 'pdf' || note.textCopy) continue;

		try {
			let timer: ReturnType<typeof setTimeout> | undefined;

			const limit = new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error('too long')), MAX_MS);
			});

			await Promise.race([copyOne(note, conversationId, signal), limit]).finally(() => clearTimeout(timer));
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') throw error;

			note.note = error instanceof Error && error.message === 'too long' ? 'no text copy: reading the PDF took too long' : 'no text copy: the PDF could not be read as text';
		}
	}
}
