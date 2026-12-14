/**
 * PDF processing utilities using PDF.js
 * Handles PDF text extraction and image conversion in the browser
 */

import { PDF_RENDERING } from '#lib/constants/index.ts';
import { MimeTypeApplication, MimeTypeImage } from '#lib/enums/index.ts';
import { cappedPdfScale, clampPdfDpi, pdfDpiToScale } from '#lib/utils/pdf-dpi.ts';
import { hardenedPdfOptions } from '#lib/utils/pdf-options.ts';
import { browser } from '$app/env';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

type TextContent = {
	items: Array<{ str: string }>;
};

let pdfjsModule: Promise<typeof import('pdfjs-dist')> | undefined;

// pdf.js and its worker are files of their own, so the app loads them only when it opens a PDF
export function loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
	pdfjsModule ??= import('pdfjs-dist').then((pdfjs) => {
		pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

		return pdfjs;
	});

	return pdfjsModule;
}

/**
 * Convert a File object to ArrayBuffer for PDF.js processing
 * @param file - The PDF file to convert
 * @returns Promise resolving to the file's ArrayBuffer
 */
async function getFileAsBuffer(file: File): Promise<ArrayBuffer> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();

		reader.onload = (event) => {
			if (event.target?.result) {
				resolve(event.target.result as ArrayBuffer);
			} else {
				reject(new Error('Failed to read file.'));
			}
		};
		reader.onerror = () => {
			reject(new Error('Failed to read file.'));
		};
		reader.readAsArrayBuffer(file);
	});
}

/**
 * Extract text content from a PDF file
 * @param file - The PDF file to process
 * @returns Promise resolving to the extracted text content
 */
export async function convertPDFToText(file: File): Promise<string> {
	if (!browser) {
		throw new Error('PDF processing is only available in the browser');
	}

	try {
		const [pdfjs, buffer] = await Promise.all([loadPdfjs(), getFileAsBuffer(file)]);
		const pdf = await pdfjs.getDocument(hardenedPdfOptions(buffer)).promise;
		const numPages = pdf.numPages;
		const textContentPromises: Promise<TextContent>[] = [];

		for (let i = 1; i <= numPages; i++) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			textContentPromises.push(pdf.getPage(i).then((page: any) => page.getTextContent()));
		}

		const textContents = await Promise.all(textContentPromises).finally(() => void pdf.destroy());
		const textItems = textContents.flatMap((textContent: TextContent) =>
			textContent.items.map((item) => item.str ?? '')
		);

		return textItems.join('\n');
	} catch (error) {
		console.error('Error converting PDF to text:', error);

		throw new Error(
			`Failed to convert PDF to text: ${error instanceof Error ? error.message : 'Unknown error'}`,
			{ cause: error }
		);
	}
}

/**
 * Convert PDF pages to PNG images as data URLs, one page at a time and no more than `maxPages` of them (a 10,000-page PDF cannot ask for 10,000 canvases);
 * a page that would be more than PDF_RENDERING.MAX_IMAGE_PIXELS is drawn smaller. `onCapped(total, shown)` is called when pages were left out.
 * @param file - The PDF file to convert
 * @param dpi - Rendering DPI (default: 108, the scale the app shipped with)
 * @returns Promise resolving to array of PNG data URLs
 */
export async function convertPDFToImage(
	file: File,
	dpi: number = PDF_RENDERING.DEFAULT_DPI,
	options: { maxPages?: number; maxTotalChars?: number; onCapped?: (total: number, shown: number) => void } = {}
): Promise<string[]> {
	if (!browser) {
		throw new Error('PDF processing is only available in the browser');
	}

	try {
		const [pdfjs, buffer] = await Promise.all([loadPdfjs(), getFileAsBuffer(file)]);
		const doc = await pdfjs.getDocument(hardenedPdfOptions(buffer)).promise;

		try {
			const images: string[] = [];

			let chars = 0;
			let budgetStop = false;

			const scale = pdfDpiToScale(clampPdfDpi(dpi));
			const shown = Math.min(doc.numPages, options.maxPages ?? PDF_RENDERING.MAX_IMAGE_PAGES);

			for (let i = 1; i <= shown; i++) {
				const page = await doc.getPage(i);
				const one = page.getViewport({ scale: 1 });
				const viewport = page.getViewport({ scale: cappedPdfScale(scale, one.width, one.height) });
				const canvas = document.createElement('canvas');
				const ctx = canvas.getContext('2d');

				canvas.width = viewport.width;
				canvas.height = viewport.height;

				if (!ctx) {
					throw new Error('Failed to get 2D context from canvas');
				}

				await page.render({ canvas: canvas, canvasContext: ctx, viewport: viewport }).promise;
				const url = canvas.toDataURL(MimeTypeImage.PNG);

				// the pages together stay under a budget too (50 pages of 36 MP could be gigabytes of text); the first page is always kept
				if (images.length > 0 && chars + url.length > (options.maxTotalChars ?? PDF_RENDERING.MAX_IMAGE_TOTAL_CHARS)) {
					canvas.width = canvas.height = 0;
					budgetStop = true;

					break;
				}

				chars += url.length;
				images.push(url);
				// the canvas is not kept: its memory is given back before the next page
				canvas.width = canvas.height = 0;
			}

			if (budgetStop || shown < doc.numPages) options.onCapped?.(doc.numPages, images.length);

			return images;
		} finally {
			void doc.destroy();
		}
	} catch (error) {
		console.error('Error converting PDF to images:', error);

		throw new Error(
			`Failed to convert PDF to images: ${error instanceof Error ? error.message : 'Unknown error'}`,
			{ cause: error }
		);
	}
}

/**
 * Check if a file is a PDF based on its MIME type
 * @param file - The file to check
 * @returns True if the file is a PDF
 */
export function isPdfFile(file: File): boolean {
	return file.type === MimeTypeApplication.PDF;
}

/**
 * Check if a MIME type represents a PDF
 * @param mimeType - The MIME type to check
 * @returns True if the MIME type is application/pdf
 */
export function isApplicationMimeType(mimeType: string): boolean {
	return mimeType === MimeTypeApplication.PDF;
}
