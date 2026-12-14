/**
 * Opens a PDF for the side panel (docs/plans/select-and-ask.md 3.7) with the hardened options (utils/pdf-options.ts). A SLOT owns the one PDF the viewer has:
 * closing it, or opening again (Retry, another file), destroys what is loading AND what has loaded, and a document that finishes loading after the slot was
 * closed is destroyed at once, because pdf.js starts a worker for every PDF it opens and a worker nobody closes lives on. A file over the byte cap is refused
 * before pdf.js sees it, and from its listed size before it is even downloaded.
 */
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import { hardenedPdfOptions } from '#lib/utils/pdf-options.ts';
import { loadPdfjs } from '#lib/utils/pdf-processing.ts';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';

export class PdfTooBig extends Error {
	constructor() {
		super('This PDF is too big to open here. Use the button at the top right to open it.');
	}
}

/** the open was cancelled (the viewer went, or a newer open replaced it): not an error to show */
export class PdfClosed extends Error {
	constructor() {
		super('closed');
	}
}

export interface PdfDocLike {
	destroy: () => Promise<void>;
}

export interface PdfLoading<D extends PdfDocLike> {
	promise: Promise<D>;
	/** stops the load and frees its worker */
	destroy: () => Promise<void>;
}

export type PdfLoader<D extends PdfDocLike> = (options: DocumentInitParameters) => Promise<PdfLoading<D>>;

/** True when a file's listed size is over the cap (undefined: not known, the bytes are checked once read). */
export const overByteCap = (size: number | undefined, limit: number = ASK_PDF.MAX_BYTES): boolean => size !== undefined && size > limit;

const realLoader: PdfLoader<PDFDocumentProxy> = async (options) => (await loadPdfjs()).getDocument(options);

export interface PdfSlot<D extends PdfDocLike> {
	open: (bytes: ArrayBuffer) => Promise<D>;
	close: () => void;
}

export function createPdfSlot<D extends PdfDocLike>(load: PdfLoader<D>, limit: number = ASK_PDF.MAX_BYTES): PdfSlot<D> {
	let current: { closed: boolean; loading: PdfLoading<D> | null; doc: D | null } | null = null;

	function close() {
		if (!current) return;

		current.closed = true;
		void current.loading?.destroy();
		void current.doc?.destroy();
		current = null;
	}

	async function open(bytes: ArrayBuffer): Promise<D> {
		close();

		if (bytes.byteLength > limit) throw new PdfTooBig();

		const mine: { closed: boolean; loading: PdfLoading<D> | null; doc: D | null } = { closed: false, doc: null, loading: null };

		current = mine;

		try {
			const loading = await load(hardenedPdfOptions(bytes));

			mine.loading = loading;

			if (mine.closed) {
				void loading.destroy();

				throw new PdfClosed();
			}

			const doc = await loading.promise;

			if (mine.closed) {
				void doc.destroy();

				throw new PdfClosed();
			}

			mine.doc = doc;

			return doc;
		} catch (e) {
			if (mine.closed && !(e instanceof PdfClosed)) throw new PdfClosed();

			throw e;
		}
	}

	return { close, open };
}

/** A slot for the real pdf.js. */
export const createRealPdfSlot = (limit?: number): PdfSlot<PDFDocumentProxy> => createPdfSlot(realLoader, limit);

/** One document, opened once, for a caller that closes it itself with `destroy()`. */
export const openPdfForAsk = (bytes: ArrayBuffer, limit?: number): Promise<PDFDocumentProxy> => createRealPdfSlot(limit).open(bytes);
