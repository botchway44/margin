/**
 * Where the dashed boxes of selected WORDS go. A Highlight can tint words but never draw an outline, so the marks are drawn rectangles: one per visual line of
 * the selection. `textRects` reads the line boxes of the TEXT in a range (never the boxes of the blocks around it: a whole-line selection would otherwise get
 * full-width boxes), `mergeLineRects` makes them one box per line in the coordinates of the scrolling content, and `bubbleTops` keeps the round buttons at the
 * right edge from landing on one another. Pure apart from `textRects`, so the rest is tested alone.
 */

export interface EdgeRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** two rects whose tops are within this many pixels are on one line */
const SAME_LINE_PX = 2;

/** The line boxes of the text a range covers, in viewport pixels. A trailing newline is left out (it is not a word). */
export function textRects(range: Range): EdgeRect[] {
	const out: EdgeRect[] = [];
	const root = range.commonAncestorContainer;
	const walker = document.createTreeWalker(root.nodeType === Node.TEXT_NODE ? (root.parentNode ?? root) : root, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		if (!range.intersectsNode(node)) continue;

		const text = node.textContent ?? '';
		let start = node === range.startContainer ? range.startOffset : 0;
		let end = node === range.endContainer ? range.endOffset : text.length;

		if (end > start && text[end - 1] === '\n') end--;

		if (end <= start) continue;

		const part = document.createRange();

		part.setStart(node, start);
		part.setEnd(node, end);

		for (const rect of part.getClientRects()) out.push({ bottom: rect.bottom, left: rect.left, right: rect.right, top: rect.top });

		start = end;
	}

	return out;
}

/** One box per visual line: rects on one line are joined left to right, empty ones dropped, then moved into the content's coordinates and padded. */
export function mergeLineRects(rects: readonly EdgeRect[], origin: { left: number; top: number }, pad = 2): Rect[] {
	const real = rects.filter((r) => r.right > r.left && r.bottom > r.top).sort((a, b) => a.top - b.top || a.left - b.left);
	const lines: EdgeRect[] = [];

	for (const r of real) {
		const last = lines[lines.length - 1];

		if (last && Math.abs(r.top - last.top) <= SAME_LINE_PX) {
			last.left = Math.min(last.left, r.left);
			last.right = Math.max(last.right, r.right);
			last.bottom = Math.max(last.bottom, r.bottom);
		} else lines.push({ ...r });
	}

	return lines.map((l) => ({ h: l.bottom - l.top + pad * 2, w: l.right - l.left + pad * 2, x: l.left - origin.left - pad, y: l.top - origin.top - pad }));
}

/**
 * The top of each bubble along the right edge. `wanted` are the tops the marks ask for, in the order of the cards; the answer is in the same order. Bubbles
 * that would overlap are stacked downward (by where they want to be), and the stack is pushed back up where it would run off the bottom.
 */
export function bubbleTops(wanted: readonly number[], size: number, gap: number, height: number): number[] {
	const order = wanted.map((_, i) => i).sort((a, b) => wanted[a] - wanted[b] || a - b);
	const placed: number[] = [];
	let floor = -Infinity;

	for (const i of order) {
		const top = Math.max(wanted[i], floor);

		placed.push(top);
		floor = top + size + gap;
	}

	const limit = Math.max(0, height - size);
	let ceiling = Infinity;

	for (let k = placed.length - 1; k >= 0; k--) {
		placed[k] = Math.max(0, Math.min(placed[k], ceiling, limit));
		ceiling = placed[k] - size - gap;
	}

	const out: number[] = [];

	order.forEach((i, k) => (out[i] = placed[k]));

	return out;
}
