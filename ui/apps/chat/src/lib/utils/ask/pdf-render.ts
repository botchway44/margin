/**
 * Reads and draws one PDF page for Ask about this page (docs/plans/select-and-ask.md 3.6, 3.7). The words come from the page's own text runs, turned into
 * the page as the person sees it (a rotated page too). A picture is cut from the page at the setting's dpi, drawn straight into a canvas the size of the
 * picture (never a whole page at a high dpi first), brought under the picture caps, with a drawing's strokes burned in. All geometry is fractions of the page.
 */
import { ANNOTATE_COLOUR, ANNOTATE_OUTLINE } from '#lib/constants/annotate.constants.ts';
import { ASK_PDF_REFUSAL } from '#lib/constants/ask-pdf.constants.ts';
import type { AskBox, AskPicture } from '#lib/types/index.ts';
import { unit } from '#lib/utils/annotate/geometry.ts';
import { type PageSize, type Pt, cropPlan } from '#lib/utils/ask/pdf.ts';
import type { PdfWord } from '#lib/utils/ask/pdf-words.ts';
import type { PDFPageProxy } from 'pdfjs-dist';

/** The page as the person sees it (a rotated page swaps its sides), in PDF points. */
export function pageSizeOf(page: PDFPageProxy): PageSize {
	const view = page.getViewport({ scale: 1 });

	return { height: view.height, width: view.width };
}

/** How many text runs a page has (read, not drawn): the viewer builds the text layer only when this is under the cap. */
export async function countRuns(page: PDFPageProxy): Promise<number> {
	return (await page.getTextContent()).items.length;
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

function burn(ctx: CanvasRenderingContext2D, strokes: readonly (readonly Pt[])[], page: PageSize, scale: number, at: { x: number; y: number }, width: number, height: number): void {
	const u = unit(width, height);

	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';

	for (const [colour, w] of [[ANNOTATE_OUTLINE, u * 2], [ANNOTATE_COLOUR, u]] as const) {
		ctx.strokeStyle = colour;
		ctx.fillStyle = colour;
		ctx.lineWidth = w;

		for (const stroke of strokes) {
			ctx.beginPath();
			stroke.forEach((p, i) => {
				const x = p.x * page.width * scale - at.x;
				const y = p.y * page.height * scale - at.y;

				if (i === 0) ctx.moveTo(x, y);
				else ctx.lineTo(x, y);
			});

			if (stroke.length === 1) ctx.lineTo(stroke[0].x * page.width * scale - at.x + 0.01, stroke[0].y * page.height * scale - at.y);

			ctx.stroke();
		}
	}
}

/** The picture of a box of a page, with a drawing's strokes burned in. Refused (with the words to tell the person) for a page with no size or a huge one. */
export async function cropPage(page: PDFPageProxy, box: AskBox, dpi: number, strokes: readonly (readonly Pt[])[] = []): Promise<Cropped> {
	const size = pageSizeOf(page);
	const plan = cropPlan(size, box, dpi);

	if (!plan.ok) return { message: ASK_PDF_REFUSAL[plan.reason], ok: false, reason: plan.reason };

	const canvas = document.createElement('canvas');

	canvas.width = plan.width;
	canvas.height = plan.height;

	const ctx = canvas.getContext('2d');

	if (!ctx) throw new Error('This browser could not make a canvas to draw the page on.');

	await page.render({ canvas, canvasContext: ctx, transform: [1, 0, 0, 1, -plan.x, -plan.y], viewport: page.getViewport({ scale: plan.scale }) }).promise;

	if (strokes.length > 0) burn(ctx, strokes, size, plan.scale, plan, plan.width, plan.height);

	const url = canvas.toDataURL('image/png');

	canvas.width = 0;

	return { ok: true, picture: { height: plan.height, url, width: plan.width }, scaled: plan.scaled };
}
