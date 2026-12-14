/**
 * Reads and draws one PDF page for Ask about this page (docs/plans/select-and-ask.md 3.6, 3.7). The words come from the page's own text runs, turned into
 * the page as the person sees it (a rotated page too). A picture is cut from the page at the setting's dpi, drawn straight into a canvas the size of the
 * picture (never a whole page at a high dpi first), brought under the picture caps, with a drawing's strokes burned in. All geometry is fractions of the page.
 */
import { ASK_PDF_REFUSAL } from '#lib/constants/ask-pdf.constants.ts';
import type { AskBox, AskPicture, AskStroke } from '#lib/types/index.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { type PageSize, cropPlan } from '#lib/utils/ask/pdf.ts';
import { marksInBox, strokesInBox } from '#lib/utils/picture/crop.ts';
import { draw } from '#lib/utils/picture/flatten.ts';
import { primitives, unit } from '#lib/utils/picture/geometry.ts';
import { pngUnderCap } from '#lib/utils/picture/png.ts';
import type { PdfWord } from '#lib/utils/ask/pdf-words.ts';
import type { PDFPageProxy } from 'pdfjs-dist';

/** The page as the person sees it (a rotated page swaps its sides), in PDF points. */
export function pageSizeOf(page: PDFPageProxy): PageSize {
	const view = page.getViewport({ scale: 1 });

	return { height: view.height, width: view.width };
}

/** The page's text runs placed on the page as seen, so a box over the screen reads the right words whatever the page's rotation. */
export async function wordsOfPage(page: PDFPageProxy): Promise<{ size: PageSize; words: PdfWord[] }> {
	const view = page.getViewport({ scale: 1 });
	const content = await page.getTextContent();
	const words: PdfWord[] = [];

	for (const item of content.items) {
		if (!('str' in item)) continue;

		const [e, f] = [item.transform[4], item.transform[5]];
		const a: number[] = view.convertToViewportPoint(e, f);
		const b: number[] = view.convertToViewportPoint(e + item.width, f + item.height);
		const x0 = Math.min(a[0], b[0]);
		const x1 = Math.max(a[0], b[0]);
		const y0 = Math.min(a[1], b[1]);
		const y1 = Math.max(a[1], b[1]);

		// back to the bottom-left convention words.ts reads: the run's baseline at `f` = page height minus its bottom
		words.push({ height: y1 - y0, str: item.str, transform: [1, 0, 0, 1, x0, view.height - y1], width: x1 - x0 });
	}

	return { size: { height: view.height, width: view.width }, words };
}

export type Cropped = { ok: true; picture: AskPicture; scaled: boolean } | { ok: false; reason: 'bad' | 'huge'; message: string };

/** The strokes burned into the cut, with the same drawing code the pictures use (the strokes are fractions of the page; the cut is a box of it). */
function burn(ctx: CanvasRenderingContext2D, strokes: readonly AskStroke[], box: AskBox, width: number, height: number): void {
	const u = unit(width, height);

	strokesInBox(strokes, box).forEach((points, i) => {
		const mark: Mark = { id: `s${i}`, kind: 'pen', note: '', page: 1, points };

		// no badge: a number on a stroke would read as a card's number
		for (const p of primitives(mark, null, width, height)) draw(ctx, p, u);
	});
}

/** The Ask pill's shapes burned into the cut, each with its own ink, width and number (a Step); fractions of the page. */
function burnMarks(ctx: CanvasRenderingContext2D, marks: readonly Mark[], box: AskBox, width: number, height: number): void {
	const u = unit(width, height);

	for (const mark of marksInBox(marks, box)) for (const p of primitives(mark, mark.kind === 'step' ? mark.n : null, width, height)) draw(ctx, p, u);
}

/** The picture of a box of a page, with a drawing's strokes burned in. Refused (with the words to tell the person) for a page with no size or a huge one. */
export async function cropPage(page: PDFPageProxy, box: AskBox, dpi: number, strokes: readonly AskStroke[] = [], marks: readonly Mark[] = []): Promise<Cropped> {
	const size = pageSizeOf(page);
	const plan = cropPlan(size, box, dpi);

	if (!plan.ok) return { message: ASK_PDF_REFUSAL[plan.reason], ok: false, reason: plan.reason };

	const canvas = document.createElement('canvas');

	canvas.width = plan.width;
	canvas.height = plan.height;

	const ctx = canvas.getContext('2d');

	if (!ctx) throw new Error('This browser could not make a canvas to draw the page on.');

	await page.render({ canvas, canvasContext: ctx, transform: [1, 0, 0, 1, -plan.x, -plan.y], viewport: page.getViewport({ scale: plan.scale }) }).promise;

	// shapes carry their own look; the plain strokes are the older way (and what the card keeps), never both
	if (marks.length > 0) burnMarks(ctx, marks, box, plan.width, plan.height);
	else if (strokes.length > 0) burn(ctx, strokes, box, plan.width, plan.height);

	try {
		// the page is drawn once; a smaller try (a noisy page over the output cap) is this canvas scaled down, never a second render of the page
		const { picture, shrunk } = await pngUnderCap((w, h) => {
			if (w === plan.width && h === plan.height) return canvas;

			const small = document.createElement('canvas');

			small.width = w;
			small.height = h;
			small.getContext('2d')?.drawImage(canvas, 0, 0, w, h);

			return small;
		}, plan.width, plan.height);

		return { ok: true, picture, scaled: plan.scaled || shrunk };
	} finally {
		canvas.width = 0;
	}
}
