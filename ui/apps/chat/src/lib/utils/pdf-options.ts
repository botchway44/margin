/**
 * The ONE set of options every place that opens a PDF with pdf.js uses (the side panel viewer, Mark up, a chat attachment's text and page pictures). A PDF is a
 * stranger's file: it is given as bytes (never an address, so nothing is fetched), `eval` is off (pdf.js builds fonts with it by default), XFA forms are off,
 * and one image and one canvas have a size cap. pdf.js runs PDF JavaScript only through a scripting manager, which this app never creates. The copy of the
 * bytes keeps the caller's own buffer intact.
 */
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';

/** the biggest single image pdf.js decodes (16 megapixels) */
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
/** the biggest canvas it draws, in bytes (the view's pixel cap at 4 bytes) */
const MAX_CANVAS_BYTES = ASK_PDF.MAX_VIEW_PIXELS * 4;

export function hardenedPdfOptions(bytes: ArrayBuffer | Uint8Array): DocumentInitParameters {
	return {
		canvasMaxAreaInBytes: MAX_CANVAS_BYTES,
		data: new Uint8Array(bytes instanceof Uint8Array ? bytes.slice() : bytes.slice(0)),
		enableXfa: false,
		isEvalSupported: false,
		maxImageSize: MAX_IMAGE_PIXELS
	};
}
