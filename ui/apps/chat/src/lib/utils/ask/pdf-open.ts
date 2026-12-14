/**
 * Opens a PDF for the side panel (docs/plans/select-and-ask.md 3.7). A PDF is a stranger's file, so it is opened with nothing it asks for: pdf.js runs no
 * PDF JavaScript here (no scripting manager exists in this app), builds no annotation layer (so no link in the file is ever a link on screen), takes no
 * `eval` for fonts, fetches nothing (the bytes are given), and limits the size of any one image and canvas. A file over the byte cap is refused before pdf.js
 * sees it.
 */
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import { loadPdfjs } from '#lib/utils/pdf-processing.ts';
import type { PDFDocumentProxy } from 'pdfjs-dist';

/** the biggest single image pdf.js decodes (16 megapixels at 4 bytes) and the biggest canvas it draws, in pixels */
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
const MAX_CANVAS_BYTES = ASK_PDF.MAX_VIEW_PIXELS * 4;

export class PdfTooBig extends Error {
	constructor() {
		super('This PDF is too big to open here. Use the button at the top right to open it.');
	}
}

export async function openPdfForAsk(bytes: ArrayBuffer, limit: number = ASK_PDF.MAX_BYTES): Promise<PDFDocumentProxy> {
	if (bytes.byteLength > limit) throw new PdfTooBig();

	const pdfjs = await loadPdfjs();

	return pdfjs.getDocument({
		canvasMaxAreaInBytes: MAX_CANVAS_BYTES,
		data: new Uint8Array(bytes.slice(0)),
		enableXfa: false,
		isEvalSupported: false,
		maxImageSize: MAX_IMAGE_PIXELS
	}).promise;
}
