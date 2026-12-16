/**
 * Where a selection is (docs/plans/select-and-ask.md 3.1, 3.7): the lines it covers and the nearest markdown heading above it, worked out from the
 * character offsets in the part's own text, and the selected thing built from a range. Pure, so it is tested without a page.
 */
import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
import type { AskFrom, AskItem } from '#lib/types/index.ts';
import { cpLength, cpSlice, sanitizePinText } from '#lib/utils/pins-block.ts';
import type { AskRange } from '#lib/utils/selection/text-range.ts';

export const LABELS: Record<AskFrom, string> = {
	attachment: 'an attachment in this chat',
	board: 'the whiteboard in this chat',
	docx: 'a file in Margin',
	file: 'a file in Margin',
	'hidden-web': 'a web page',
	image: 'a file in Margin',
	log: 'a log in Margin',
	pdf: 'a file in Margin',
	run: 'a scheduled run in Margin',
	web: 'a web page'
};

const MARKDOWN = /\.(md|markdown|mdx)$/i;
const HEADING = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/;

function lineAt(text: string, index: number): number {
	let line = 1;

	for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;

	return line;
}

/** The first and last line (from 1) a range covers. A range that ends right after a line break stays on the line before it. */
export function linesOf(text: string, start: number, end: number): [number, number] {
	return [lineAt(text, start), lineAt(text, Math.max(start, end - 1))];
}

/** The last markdown heading on or above `line` (from 1), clipped; undefined when there is none. */
export function nearestHeading(text: string, line: number): string | undefined {
	const lines = text.split('\n');

	for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
		const found = HEADING.exec(lines[i]);

		if (found) return sanitizePinText(found[1], ASK_LIMITS.MAX_HEADING) || undefined;
	}

	return undefined;
}

/** The nearest heading at or above paragraph `n` of a Word file, clipped; undefined when none lies above. */
function docxHeading(headings: readonly { at: number; text: string }[] | undefined, n: number): string | undefined {
	const above = (headings ?? []).filter((h) => h.at <= n).at(-1);

	return above ? sanitizePinText(above.text, ASK_LIMITS.MAX_HEADING) || undefined : undefined;
}

/** The selected thing for words a person selected in a part (the quote is cut at its cap, and `cut` says so). */
export function itemFromRange(range: AskRange, id: string): AskItem {
	const lines = linesOf(range.text, range.start, range.end);
	const markdown = MARKDOWN.test(range.title) || MARKDOWN.test(range.id);
	const heading = markdown ? nearestHeading(range.text, lines[0]) : undefined;
	const cut = cpLength(range.quoted) > ASK_LIMITS.MAX_QUOTE;
	const title = cpSlice(sanitizePinText(range.title, ASK_LIMITS.MAX_TITLE), ASK_LIMITS.MAX_TITLE);

	// a Word file's text is one paragraph to a line: its place is paragraphs (it has no pages we can trust) and the heading above them
	const docxHead = range.from === 'docx' ? docxHeading(range.headings, lines[0]) : undefined;

	// a PDF page's text layer is a page, not lines: the place is the page and the offsets that put the marker back
	const at: AskItem['at'] =
		range.from === 'docx'
			? { end: range.end, ...(docxHead ? { heading: docxHead } : {}), paragraphs: lines, start: range.start }
			: range.page !== undefined
				? { end: range.end, page: range.page, start: range.start }
				: { end: range.end, ...(heading ? { heading } : {}), lines, start: range.start };

	return {
		at,
		comment: '',
		id,
		kind: 'words',
		quote: cut ? cpSlice(range.quoted, ASK_LIMITS.MAX_QUOTE) : range.quoted,
		source: {
			from: range.from,
			label: LABELS[range.from],
			title: title || 'Untitled',
			...(range.version ? { version: range.version } : {}),
			where: cpSlice(sanitizePinText(range.where, 2000), 2000)
		},
		...(cut ? { cut: true } : {})
	};
}

/** The whole text file (or Word file: `from: 'docx'`, a paragraph to a line) as one thing: its words up to the quote cap (`cut` when longer), every line. */
export function itemFromFile(
	file: { name: string; path: string; text: string; version?: string; from?: 'file' | 'docx' },
	id: string
): AskItem {
	const from = file.from ?? 'file';
	const range: AskRange = {
		end: file.text.length,
		from,
		id: file.path,
		quoted: file.text.trim(),
		rect: { bottom: 0, left: 0, right: 0, top: 0 },
		start: 0,
		text: file.text,
		title: file.name,
		version: file.version,
		where: file.path
	};
	const item = itemFromRange(range, id);

	const count = (from === 'docx' ? file.text.trimEnd() : file.text).split('\n').length;

	return { ...item, at: from === 'docx' ? { paragraphs: [1, count] } : { lines: [1, count] }, kind: 'file' };
}
