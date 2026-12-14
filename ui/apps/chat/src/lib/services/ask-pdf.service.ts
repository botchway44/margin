/**
 * Select and ask for a PDF page (docs/plans/select-and-ask.md 3.6, 3.7): an Area, a Drawing or the whole page becomes a card, with a picture cut from the
 * page and the words under it from the PDF's own text. Words the person selects in the text layer go through ask.service (the one selection helper).
 * Nothing here calls the model. Logs hold the kind only.
 */
import { ASK_REFUSAL_TEXT } from '#lib/constants/ask.constants.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import type { AskBox, AskItem } from '#lib/types/index.ts';
import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
import { type PdfSource, type Pt, boxOfPoints, drawingBox, pdfPictureItem } from '#lib/utils/ask/pdf.ts';
import { cropPage, wordsOfPage } from '#lib/utils/ask/pdf-render.ts';
import { pageWords, wordsInBox } from '#lib/utils/ask/pdf-words.ts';
import { page as route } from '$app/state';
import type { PDFPageProxy } from 'pdfjs-dist';
import { toast } from 'svelte-sonner';
import { logEvent } from './runlog';

export interface PdfAskInput {
	/** the page picked on screen, from 1 */
	n: number;
	page: PDFPageProxy;
	dpi: number;
	source: PdfSource;
}

/** Adds the card to the chat on screen (or the new chat's, opening New chat first). Returns whether it was added. */
async function add(item: AskItem): Promise<boolean> {
	const chat = chatIdOnPage(route.route.id, route.params.id);
	const target = askTarget(chat, route.route.id);
	const result = askStore.add(target.key, item);

	if (!result.ok) {
		toast.info(ASK_REFUSAL_TEXT[result.reason]);

		return false;
	}

	if (target.openNewChat) await conversationsStore.openNewChat();

	logEvent('ask.add', chat ?? null, { from: 'pdf', kind: item.kind });

	return true;
}

/** What the card holds: the picture of the box (with strokes), the words under it. Says why when the page cannot be pictured. */
async function item(input: PdfAskInput, kind: 'area' | 'drawing' | 'page', box: AskBox, strokes: readonly (readonly Pt[])[] = [], wordsBox: AskBox = box): Promise<AskItem | null> {
	const [cropped, read] = await Promise.all([cropPage(input.page, box, input.dpi, strokes), wordsOfPage(input.page)]);

	if (!cropped.ok) {
		toast.info(cropped.message);

		return null;
	}

	const words = kind === 'page' ? pageWords(read.words, read.size) : wordsInBox(read.words, read.size, wordsBox);

	return pdfPictureItem({ box, cut: words.cut, id: crypto.randomUUID(), kind, page: input.n, picture: cropped.picture, quote: words.text, source: input.source });
}

export async function askAboutPdfArea(input: PdfAskInput, box: AskBox): Promise<boolean> {
	const made = await item(input, 'area', box);

	return made ? add(made) : false;
}

export async function askAboutPdfPage(input: PdfAskInput): Promise<boolean> {
	const made = await item(input, 'page', { h: 1, w: 1, x: 0, y: 0 });

	return made ? add(made) : false;
}

/** The strokes (fractions of the page) become one card: a picture of the strokes' box with room round it, the strokes burned in. */
export async function askAboutPdfDrawing(input: PdfAskInput, strokes: readonly (readonly Pt[])[], size: { width: number; height: number }): Promise<boolean> {
	const box = drawingBox(strokes, size);

	if (!box) return false;

	// the picture has room round the strokes, but what the person drew ABOUT is under the strokes: only those words are quoted
	const made = await item(input, 'drawing', box, strokes, boxOfPoints(strokes.flat()) ?? box);

	return made ? add(made) : false;
}
