/**
 * Select and ask for a PDF page (docs/plans/select-and-ask.md 3.6, 3.7): an Area, a Drawing or the whole page becomes a card, with a picture cut from the
 * page and the words under it from the PDF's own text. Words the person selects in the text layer go through ask.service (the one selection helper).
 * Nothing here calls the model. Logs hold the kind only.
 */
import { proposeAskItem } from '#lib/services/ask.service.ts';
import type { AskBox, AskItem, AskStroke } from '#lib/types/index.ts';
import { askAnchor } from '#lib/utils/ask/float-anchor.ts';
import { type PdfSource, pdfPictureItem } from '#lib/utils/ask/pdf.ts';
import { cropPage, pageSizeOf, wordsOfPage } from '#lib/utils/ask/pdf-render.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { outlineStrokes } from '#lib/utils/ask/ink-outline.ts';
import { drawingBox, strokesBox } from '#lib/utils/picture/crop.ts';
import { pageWords, wordsInBox } from '#lib/utils/ask/pdf-words.ts';
import type { PDFPageProxy } from 'pdfjs-dist';
import { toast } from 'svelte-sonner';

export interface PdfAskInput {
	/** the page picked on screen, from 1 */
	n: number;
	page: PDFPageProxy;
	dpi: number;
	source: PdfSource;
	/** the page's picture on screen: the comment popover hangs under a box of it */
	frame?: () => Element | undefined;
	/** told the id once the card is really added (after the comment popover) */
	onadded?: (id: string) => void;
}

function propose(input: PdfAskInput, made: AskItem, box: AskBox, actions: readonly string[] = []): boolean {
	return proposeAskItem(made, { anchor: askAnchor(() => input.frame?.(), box, actions), onadded: input.onadded });
}

/** What the card holds: the picture of the box (with strokes), the words under it. Says why when the page cannot be pictured. */
async function item(input: PdfAskInput, kind: 'area' | 'drawing' | 'page', box: AskBox, strokes: readonly AskStroke[] = [], wordsBox: AskBox = box, marks: readonly Mark[] = []): Promise<AskItem | null> {
	const [cropped, read] = await Promise.all([cropPage(input.page, box, input.dpi, strokes, marks), wordsOfPage(input.page)]);

	if (!cropped.ok) {
		toast.info(cropped.message);

		return null;
	}

	const words = kind === 'page' ? pageWords(read.words, read.size) : wordsInBox(read.words, read.size, wordsBox);

	return pdfPictureItem({ box, cut: words.cut, id: crypto.randomUUID(), kind, page: input.n, picture: cropped.picture, quote: words.text, source: input.source, strokes: kind === 'drawing' ? [...strokes] : undefined });
}

export async function askAboutPdfArea(input: PdfAskInput, box: AskBox): Promise<boolean> {
	const made = await item(input, 'area', box);

	return made ? propose(input, made, box) : false;
}

export async function askAboutPdfPage(input: PdfAskInput): Promise<boolean> {
	const whole = { h: 1, w: 1, x: 0, y: 0 };
	const made = await item(input, 'page', whole);

	return made ? propose(input, made, whole, ['ask-picture-whole', 'ask-draw-add']) : false;
}

/** The strokes (fractions of the page) become one card: a picture of the strokes' box with room round it, the strokes burned in. */
export async function askAboutPdfDrawing(input: PdfAskInput, strokes: readonly AskStroke[]): Promise<boolean> {
	if (strokes.length === 0) return false;

	return addDrawn(input, strokes, []);
}

/** The Ask pill's shapes on a page (lines, arrows, rectangles, ellipses, steps, labels, pen) become one card: the shapes burned in with their own ink, their outline kept. */
export async function askAboutPdfMarks(input: PdfAskInput, marks: readonly Mark[]): Promise<boolean> {
	if (marks.length === 0) return false;

	const size = pageSizeOf(input.page);

	return addDrawn(input, outlineStrokes(marks, size.width, size.height), marks);
}

async function addDrawn(input: PdfAskInput, strokes: readonly AskStroke[], marks: readonly Mark[]): Promise<boolean> {
	// the page's own size, so a quarter of its shorter side is the same on screen at any zoom
	const size = pageSizeOf(input.page);
	const box = drawingBox(strokes, size.width, size.height);

	// the picture has room round the strokes, but what the person drew ABOUT is under the strokes: only those words are quoted
	const made = await item(input, 'drawing', box, strokes, strokesBox(strokes) ?? box, marks);

	return made ? propose(input, made, box, ['ask-draw-add']) : false;
}
