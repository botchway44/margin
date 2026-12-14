/**
 * The words under an area on a text surface (docs/plans/select-and-ask.md 3.9, S6), read from the page itself: the text under the box's two corners
 * (`caretRangeFromPoint`) is selected for an instant and read by the ONE shared selection helper, so the result is exactly what selecting those words would
 * give: one part, text only, invisible characters removed. A box over empty space gives nothing. The layer the stage sits on is hidden for the
 * moment of the read (one task, no paint between), so the page under it can be asked.
 */
import type { AskBox } from '#lib/types/index.ts';
import { boxOnScreen, type PanelRegion } from '#lib/utils/picture/panel.ts';
import { type AskRange, askRangeFromSelection } from '#lib/utils/selection/text-range.ts';

/** Keep a corner a hair inside the box, so the line the box only touches is not taken. */
const INSET = 1;

function caretAt(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
	const range = doc.caretRangeFromPoint(x, y);

	return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/** Moves a point in a text node out to the edge of the word it is in (never into another node), so a corner never cuts a word in half. */
function wordEdge(point: { node: Node; offset: number }, toward: 'start' | 'end'): { node: Node; offset: number } {
	const text = point.node.nodeType === Node.TEXT_NODE ? (point.node.textContent ?? '') : null;

	if (text === null) return point;

	let at = Math.min(point.offset, text.length);

	if (toward === 'start') while (at > 0 && !/\s/.test(text[at - 1])) at--;
	else while (at < text.length && !/\s/.test(text[at])) at++;

	return { node: point.node, offset: at };
}

const CELL = 'td,th';

const cellOf = (node: Node): Element | null => (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)?.closest(CELL) ?? null;

/**
 * A box that starts in one table cell and ends in another: the words of the cells whose own rectangles meet the box, one cell after another, and not every cell
 * between the two corners in page order (a narrow box down the third column of a table would otherwise read the first two columns of the rows between). Null when
 * the corners are not in two cells of one table, or no cell's words could be read.
 */
function cellsUnder(first: Node, last: Node, screen: { bottom: number; left: number; right: number; top: number }, selection: Selection, doc: Document): AskRange | null {
	const a = cellOf(first);
	const b = cellOf(last);
	const table = a?.closest('table');

	if (!a || !b || a === b || !table || b.closest('table') !== table) return null;

	const hit = [...table.querySelectorAll(CELL)].filter((cell) => {
		const r = cell.getBoundingClientRect();

		return cell.closest('table') === table && r.right > screen.left + INSET && r.left < screen.right - INSET && r.bottom > screen.top + INSET && r.top < screen.bottom - INSET;
	});
	const read: AskRange[] = [];

	for (const cell of hit) {
		selection.selectAllChildren(cell);

		const found = askRangeFromSelection(selection, doc);

		if (found.ok && found.range.quoted.trim()) read.push(found.range);
	}

	if (read.length === 0) return null;

	return { ...read[0], end: Math.max(...read.map((r) => r.end)), quoted: read.map((r) => r.quoted).join('\n'), start: Math.min(...read.map((r) => r.start)) };
}

/** The words under `box` (a box of the picture of `region`), or null. `shield` is the layer over the page, hidden while this reads. */
export function wordsUnder(box: AskBox, region: PanelRegion, shield: HTMLElement | null, doc: Document = document): AskRange | null {
	const screen = boxOnScreen(box, region);
	const before = shield?.style.visibility ?? '';
	const selection = doc.getSelection();

	if (!selection) return null;

	if (shield) shield.style.visibility = 'hidden';

	try {
		const from = caretAt(doc, screen.left + INSET, screen.top + INSET);
		const to = caretAt(doc, screen.right - INSET, screen.bottom - INSET);

		if (!from || !to) return null;

		const first = wordEdge(from, 'start');
		const last = wordEdge(to, 'end');

		const cells = cellsUnder(first.node, last.node, screen, selection, doc);

		if (cells) return cells;

		selection.setBaseAndExtent(first.node, first.offset, last.node, last.offset);

		const found = askRangeFromSelection(selection, doc);
		const lands = selection.rangeCount > 0 && [...selection.getRangeAt(0).getClientRects()].some((r) => r.right > screen.left && r.left < screen.right && r.bottom > screen.top && r.top < screen.bottom);

		return found.ok && lands ? found.range : null;
	} finally {
		selection.removeAllRanges();

		if (shield) shield.style.visibility = before;
	}
}
