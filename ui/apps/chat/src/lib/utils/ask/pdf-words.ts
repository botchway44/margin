/**
 * The words on a PDF page, from the page's own text (what pdf.js's getTextContent gives). Pure: it takes the runs and a box and answers a string, so it
 * is tested without pdf.js. PDF units: origin bottom-left, y up; a box is fractions of the page, origin top-left, y down. A page with no text (a scan)
 * gives '' and never an error. At most `MAX_TEXT_ITEMS` runs are read and the words are cut at the quote cap, and `cut` says so.
 */
import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import type { AskBox } from '#lib/types/index.ts';
import type { PageSize } from '#lib/utils/ask/pdf.ts';
import { cpLength, cpSlice } from '#lib/utils/pins-block.ts';

export interface PdfWord {
	str: string;
	/** [a, b, c, d, e, f]: e and f are where the baseline starts, in PDF points */
	transform: number[];
	width: number;
	height: number;
}

export interface Words {
	text: string;
	cut: boolean;
}

interface Placed {
	str: string;
	x0: number;
	x1: number;
	/** top and bottom as fractions of the page, top-left origin */
	y0: number;
	y1: number;
}

function place(item: PdfWord, size: PageSize): Placed | null {
	if (!item.str.trim() || !(item.width > 0)) return null;

	const [, , , d, e, f] = item.transform;
	const h = item.height > 0 ? item.height : Math.abs(d);

	return { str: item.str, x0: e / size.width, x1: (e + item.width) / size.width, y0: 1 - (f + h) / size.height, y1: 1 - (f - h * 0.2) / size.height };
}

/** Whole words, not half words: a cut grows to the spaces around it. */
function snap(text: string, from: number, to: number): string {
	let a = Math.max(0, Math.min(text.length, from));
	let b = Math.max(a, Math.min(text.length, to));

	while (a > 0 && !/\s/.test(text[a - 1])) a--;
	while (b < text.length && !/\s/.test(text[b])) b++;

	return text.slice(a, b);
}

function join(hits: { line: number; text: string; x: number }[]): Words {
	hits.sort((a, b) => a.line - b.line || a.x - b.x);

	// pdf.js splits a line into runs and keeps the spaces as runs of its own: runs on one line join as they are, lines join with a break
	let out = '';
	let last = Number.NaN;

	for (const h of hits) {
		out += (out === '' ? '' : h.line === last ? '' : '\n') + h.text;
		last = h.line;
	}

	const text = out.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();

	if (cpLength(text) <= ASK_LIMITS.MAX_QUOTE) return { cut: false, text };

	return { cut: true, text: cpSlice(text, ASK_LIMITS.MAX_QUOTE) };
}

/** The words a box touches, a line at a time, top to bottom. */
export function wordsInBox(items: readonly PdfWord[], size: PageSize, box: AskBox): Words {
	const read = items.slice(0, ASK_PDF.MAX_TEXT_ITEMS);
	const hits: { line: number; text: string; x: number }[] = [];
	const x0 = box.x;
	const x1 = box.x + box.w;
	const y0 = box.y;
	const y1 = box.y + box.h;

	for (const item of read) {
		const p = place(item, size);

		if (!p) continue;

		const overlapX = Math.min(p.x1, x1) - Math.max(p.x0, x0);
		const overlapY = Math.min(p.y1, y1) - Math.max(p.y0, y0);

		// more than a sliver of the line's height, and the box really touches the run
		if (overlapX <= 0 || overlapY < (p.y1 - p.y0) * 0.4) continue;

		const span = p.x1 - p.x0;
		const from = Math.round(((Math.max(p.x0, x0) - p.x0) / span) * p.str.length);
		const to = Math.round(((Math.min(p.x1, x1) - p.x0) / span) * p.str.length);

		hits.push({ line: Math.round(p.y0 * size.height), text: snap(p.str, from, to), x: p.x0 });
	}

	const words = join(hits);

	return { cut: words.cut || items.length > read.length, text: words.text };
}

/** All the words of a page (the whole box). */
export function pageWords(items: readonly PdfWord[], size: PageSize = { height: 792, width: 612 }): Words {
	return wordsInBox(items, size, { h: 1, w: 1, x: 0, y: 0 });
}
