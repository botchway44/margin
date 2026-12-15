/**
 * The bytes of a PDF attached in a chat (docs/plans/chat-pdf-in-panel.md): read from the file still waiting in the message box, or decoded from what the
 * stored message holds. The preview dialog and the side panel read through this one helper, so both see the same file. Pure: nothing here opens the PDF.
 */
import { overByteCap, PdfTooBig } from '#lib/utils/ask/pdf-open.ts';

export interface AttachmentPdfSource {
	/** the file still waiting in the message box */
	file?: File | null;
	/** the stored message's copy, base64 */
	base64?: string;
	/** the size the attachment lists */
	size?: number;
}

/** The base64 text decodes to this many bytes (padding counted). */
function decodedLength(base64: string): number {
	const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;

	return Math.max(0, Math.floor((base64.length * 3) / 4) - pad);
}

/** The file's size without reading it: the waiting file's own, else the listed one, else what the stored copy decodes to. undefined when there is no file at all. */
export function attachmentPdfSize(source: AttachmentPdfSource): number | undefined {
	if (source.file) return source.file.size;

	if (source.size !== undefined) return source.size;

	return source.base64 ? decodedLength(source.base64) : undefined;
}

/** True when there is a file to read. */
export const hasAttachmentPdf = (source: AttachmentPdfSource): boolean => Boolean(source.file || source.base64);

/** The file's bytes. Over the 100 MB cap by its size: refused before anything is decoded. */
export async function attachmentPdfBytes(source: AttachmentPdfSource): Promise<ArrayBuffer> {
	if (overByteCap(attachmentPdfSize(source))) throw new PdfTooBig();

	if (source.file) return source.file.arrayBuffer();

	if (!source.base64) throw new Error('No PDF file available');

	const text = atob(source.base64);
	const bytes = new Uint8Array(text.length);

	for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);

	return bytes.buffer;
}

/** The key one attachment is known by (its markers and cards): two attachments with one name never share it. */
export const attachmentPdfKey = (id: string, index: number | undefined, size: number | undefined): string => `attachment:${id}:${index ?? 'draft'}:${size ?? 0}`;
