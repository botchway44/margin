/**
 * A PDF page as selected things (docs/plans/select-and-ask.md 3.6, 3.7). Pure: where a box is (fractions 0..1 of the PAGE, so zoom, resize and a
 * re-render never move it), how big its picture may be, and the selected thing built from it. Nothing here touches the page or pdf.js.
 */
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import type { AskBox, AskItem, AskStroke } from '#lib/types/index.ts';
import { LABELS } from '#lib/utils/ask/place.ts';
import { limitStrokes } from '#lib/utils/picture/crop.ts';
import { fitSize } from '#lib/utils/picture/flatten-size.ts';
import { cpSlice, sanitizePinText } from '#lib/utils/pins-block.ts';
import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';

/** A page's size in PDF points (72 to the inch). */
export interface PageSize {
	width: number;
	height: number;
}

export type CropPlan =
	| { ok: true; scale: number; x: number; y: number; width: number; height: number; scaled: boolean }
	| { ok: false; reason: 'bad' | 'huge' };

/**
 * How to draw a box of a page: the scale to render at, where the box starts in that render and the picture's size. The picture is at the setting's dpi,
 * brought under the picture caps (1,568 px, 1.3 megapixels) BEFORE anything is drawn, so a whole page at 600 dpi never allocates the big canvas.
 */
export function cropPlan(page: PageSize, box: AskBox, dpi: number): CropPlan {
	const { height, width } = page;

	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || !Number.isFinite(dpi) || dpi <= 0) return { ok: false, reason: 'bad' };

	if (width > ASK_PDF.MAX_PAGE_POINTS || height > ASK_PDF.MAX_PAGE_POINTS) return { ok: false, reason: 'huge' };

	const wanted = dpi / 72;
	const w = Math.max(1, Math.round(box.w * width * wanted));
	const h = Math.max(1, Math.round(box.h * height * wanted));
	const fit = fitSize(w, h);
	const scale = wanted * (fit.width / w);

	return { height: fit.height, ok: true, scale, scaled: fit.scaled, width: fit.width, x: box.x * width * scale, y: box.y * height * scale };
}

/** The scale the page on screen is drawn at: the room it has times the zoom, brought down so its canvas never holds more than the view cap. */
export function viewScale(page: PageSize, room: number, zoom: number, dpr: number): number {
	const wanted = (room / page.width) * zoom;
	const pixels = page.width * page.height * wanted * wanted * dpr * dpr;

	return pixels > ASK_PDF.MAX_VIEW_PIXELS ? wanted * Math.sqrt(ASK_PDF.MAX_VIEW_PIXELS / pixels) : wanted;
}

export interface PdfSource {
	/** where it came from: a file in Margin (the default) or a PDF attached in a chat */
	from?: 'pdf' | 'attachment';
	/** the file's name */
	title: string;
	/** the file's path in Margin */
	path: string;
	/** `${modified}:${size}` when selected */
	version?: string;
}

export interface PdfPictureInput {
	id: string;
	kind: 'area' | 'drawing' | 'page';
	page: number;
	box: AskBox;
	picture: NonNullable<AskItem['picture']>;
	/** the PDF's own words under the box ('' for a scan, which has none) */
	quote: string;
	/** a drawing's pen strokes, fractions of the page (kept so the page can show them again) */
	strokes?: AskStroke[];
	/** the words were cut to a cap */
	cut?: boolean;
	source: PdfSource;
}

/** An area, a drawing or a whole page of a PDF as a selected thing: its picture, its box on the page and the words under it. */
export function pdfPictureItem(input: PdfPictureInput): AskItem {
	const title = cpSlice(sanitizePinText(input.source.title, ASK_LIMITS.MAX_TITLE), ASK_LIMITS.MAX_TITLE);
	const quote = input.quote.trim();

	return {
		at: { box: input.box, page: input.page },
		comment: '',
		id: input.id,
		kind: input.kind,
		picture: input.picture,
		...(quote ? { quote } : {}),
		...(input.strokes && input.strokes.length > 0 ? { strokes: limitStrokes(input.strokes) } : {}),
		source: {
			from: input.source.from ?? 'pdf',
			label: LABELS[input.source.from ?? 'pdf'],
			title: title || 'Untitled',
			...(input.source.version ? { version: input.source.version } : {}),
			where: cpSlice(sanitizePinText(input.source.path, 2000), 2000)
		},
		...(input.cut ? { cut: true } : {})
	};
}

/** True when a page's text layer may be built: more runs than the cap (a page of tens of thousands, built again on every zoom) is skipped, not drawn slowly. */
export function textLayerAllowed(runs: number): boolean {
	return runs <= ASK_PDF.MAX_TEXT_ITEMS;
}
