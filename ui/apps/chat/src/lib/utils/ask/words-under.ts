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

		selection.setBaseAndExtent(first.node, first.offset, last.node, last.offset);

		const found = askRangeFromSelection(selection, doc);
		const lands = selection.rangeCount > 0 && [...selection.getRangeAt(0).getClientRects()].some((r) => r.right > screen.left && r.left < screen.right && r.bottom > screen.top && r.top < screen.bottom);

		return found.ok && lands ? found.range : null;
	} finally {
		selection.removeAllRanges();

		if (shield) shield.style.visibility = before;
	}
}
