/**
 * What is written under a mark on a PDF page (docs/plans/annotate.md 5.2). Pure: it takes the page's text items (what pdf.js's
 * getTextContent gives) and the mark, and answers a short string. PDF units: origin bottom-left, y up; a mark is fractions of the picture,
 * origin top-left, y down. No text layer (a scan) gives '' and never an error.
 */
import {
	ANNOTATE_MAX_COVERED,
	ANNOTATE_NOTE_SQUARE_PX
} from '#lib/constants/annotate.constants.ts';
import { type Mark, pointsOf } from '#lib/utils/annotate/model.ts';

export interface PdfTextItem {
	str: string;
	/** [a, b, c, d, e, f]: e and f are where the baseline starts, in PDF points */
	transform: number[];
	width: number;
	height: number;
}

/** The page's own size in PDF points (the picture is this at 72 dpi times the scale). */
export interface PageSize {
	width: number;
	height: number;
}

export interface Rect {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

/** The 108 dpi picture is 1.5 times the page, so 24 picture pixels are 16 points. */
const NOTE_POINTS = ANNOTATE_NOTE_SQUARE_PX / 1.5;

/** The part of the page a mark covers, as fractions of the picture. */
export function markRect(mark: Mark, size: PageSize): Rect {
	if (mark.kind === 'note' || mark.kind === 'text') {
		const hx = NOTE_POINTS / 2 / size.width;
		const hy = NOTE_POINTS / 2 / size.height;

		return { x0: mark.at.x - hx, x1: mark.at.x + hx, y0: mark.at.y - hy, y1: mark.at.y + hy };
	}

	const pts = pointsOf(mark);
	const xs = pts.map((p) => p.x);
	const ys = pts.map((p) => p.y);

	return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

interface Placed {
	str: string;
	x0: number;
	x1: number;
	y0: number;
	y1: number;
}

function place(item: PdfTextItem, size: PageSize): Placed | null {
	if (!item.str.trim() || !(item.width > 0)) return null;

	const [, , , , e, f] = item.transform;
	const h = item.height > 0 ? item.height : Math.abs(item.transform[3]);

	return {
		str: item.str,
		x0: e / size.width,
		x1: (e + item.width) / size.width,
		// the glyphs sit above the baseline; a little below it for descenders
		y0: 1 - (f + h) / size.height,
		y1: 1 - (f - h * 0.2) / size.height
	};
}

/** Words, not half words: grow a cut to the spaces around it. */
function snap(text: string, from: number, to: number): string {
	let a = Math.max(0, Math.min(text.length, from));
	let b = Math.max(a, Math.min(text.length, to));

	while (a > 0 && !/\s/.test(text[a - 1])) a--;
	while (b < text.length && !/\s/.test(text[b])) b++;

	return text.slice(a, b);
}

export function textUnderMark(items: PdfTextItem[], size: PageSize, mark: Mark): string {
	const r = markRect(mark, size);
	const hits: { text: string; line: number; x: number }[] = [];

	for (const item of items) {
		const p = place(item, size);

		if (!p) continue;

		const overlapY = Math.min(p.y1, r.y1) - Math.max(p.y0, r.y0);
		const overlapX = Math.min(p.x1, r.x1) - Math.max(p.x0, r.x0);

		// more than a sliver of the line's height, and the mark really touches the run
		if (overlapX <= 0 || overlapY < (p.y1 - p.y0) * 0.4) continue;

		const span = p.x1 - p.x0;
		const from = Math.round(((Math.max(p.x0, r.x0) - p.x0) / span) * p.str.length);
		const to = Math.round(((Math.min(p.x1, r.x1) - p.x0) / span) * p.str.length);

		hits.push({ line: Math.round(p.y0 * size.height * 2), text: snap(p.str, from, to), x: p.x0 });
	}

	hits.sort((a, b) => a.line - b.line || a.x - b.x);

	// pdf.js splits a line into runs and keeps the spaces as runs of their own, so runs on one line join as they are
	let out = '';
	let last = Number.NaN;

	for (const h of hits) {
		out += (h.line === last || out === '' ? '' : ' ') + h.text;
		last = h.line;
	}

	return out.replace(/\s+/g, ' ').trim().slice(0, ANNOTATE_MAX_COVERED);
}
