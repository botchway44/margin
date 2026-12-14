// What is PAINTED decides (docs/plans/pick-on-live-page.md, S4b final design). The pick layer lists the text runs of a block or a page with the boxes of their lines, using only
// geometric rules (display, size, clipping, the window). This module keeps a run only when EVERY one of its line boxes shows TEXT-LIKE ink in a capture of the page:
//   - ink = a pixel more than FLAT_RANGE (of 255) from the region's DOMINANT colour (the paper),
//   - ink in at least 30% of the box's rows (rows with any ink pixel) and in at least 60% of its ~0.5em cells along the line (cells with any ink pixel),
//   - and no stretch of more than 3 empty cells (a cover over part of the line leaves a flat stretch).
// A flat region (hidden by opacity, the same colour, a cover of any kind, a mask, a blend, a dialog ...) fails; so does a 2x2 dot, a line through it, a stripe behind it, or a
// cover over part of the line (decoys): none of them looks like text. Text that is really drawn always has anti-aliased strokes in most rows and cells.
// Whatever the page's own layer artwork (outlines, bubbles) covers is left out of the regions (the layer reports it); a box wholly under artwork cannot be judged.
// A run is kept only if it passes in EVERY capture it is given (two, taken apart in time). Pure: bitmaps in, words out.

const FLAT_RANGE = 24; // the largest per-channel difference (of 255) from the paper that is not ink
const MIN_ROWS = 0.3; // share of rows that must hold ink
const MIN_CELLS = 0.6; // share of cells that must hold ink
const MAX_GAP = 3; // the longest stretch of empty cells that is still text (a word gap is under one cell)
const MAX_RECTS = 3000; // line boxes checked in one read; the rest are unverified (fail closed)
const WORD_CAP = 4000;
const SHORT_RUN = 2; // a run of this many characters or fewer (a full stop, a bullet) needs only some ink

/**
 * A frame is { data (BGRA or RGBA, 4 bytes a pixel), width, height (pixels), cssW, cssH (the page area it shows, CSS px), ox, oy (CSS px of its top left) }.
 * Whether the box { l, t, r, b } (CSS px, in the same space as the frame) shows text: true, false, or null when layer artwork (`opts.mask`, rects in the same space) covers all of it.
 */
function regionReadable(frame, box, opts = {}) {
	const range = opts.range || FLAT_RANGE;
	const sx = frame.width / frame.cssW;
	const sy = frame.height / frame.cssH;
	const left = box.l - (frame.ox || 0);
	const top = box.t - (frame.oy || 0);
	const right = box.r - (frame.ox || 0);
	const bottom = box.b - (frame.oy || 0);
	let x0 = Math.ceil((left + 1) * sx);
	let x1 = Math.floor((right - 1) * sx);
	let y0 = Math.ceil((top + 1) * sy);
	let y1 = Math.floor((bottom - 1) * sy);

	// a box too small to inset is read whole
	if (x1 <= x0) { x0 = Math.floor(left * sx); x1 = Math.ceil(right * sx); }
	if (y1 <= y0) { y0 = Math.floor(top * sy); y1 = Math.ceil(bottom * sy); }
	x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(frame.width, x1); y1 = Math.min(frame.height, y1);

	if (x1 <= x0 || y1 <= y0) return false; // nothing of it is in the picture

	// the layer's artwork over this box, in device pixels
	const masks = [];

	for (const m of opts.mask || []) {
		const mx0 = Math.floor((m.l - (frame.ox || 0)) * sx);
		const mx1 = Math.ceil((m.r - (frame.ox || 0)) * sx);
		const my0 = Math.floor((m.t - (frame.oy || 0)) * sy);
		const my1 = Math.ceil((m.b - (frame.oy || 0)) * sy);

		if (mx1 > x0 && mx0 < x1 && my1 > y0 && my0 < y1) masks.push([mx0, my0, mx1, my1]);
	}

	const masked = (x, y) => {
		for (let k = 0; k < masks.length; k++) { const m = masks[k]; if (x >= m[0] && x < m[2] && y >= m[1] && y < m[3]) return true; }

		return false;
	};
	const d = frame.data;
	const W = frame.width;

	// pass 1: the paper, the most common colour (4,096 bins; every 2nd pixel of every 2nd row is enough)
	const count = new Uint32Array(4096);
	const sum = [new Float64Array(4096), new Float64Array(4096), new Float64Array(4096)];
	let seen = 0;

	for (let y = y0; y < y1; y += 2) {
		for (let x = x0; x < x1; x += 2) {
			if (masks.length && masked(x, y)) continue;
			const i = (y * W + x) * 4;
			const a = d[i], b = d[i + 1], c = d[i + 2];
			const bin = ((a >> 4) << 8) | ((b >> 4) << 4) | (c >> 4);

			count[bin]++; sum[0][bin] += a; sum[1][bin] += b; sum[2][bin] += c; seen++;
		}
	}

	if (!seen) return masks.length ? null : false;
	let best = 0;

	for (let k = 1; k < 4096; k++) if (count[k] > count[best]) best = k;
	const p0 = sum[0][best] / count[best], p1 = sum[1][best] / count[best], p2 = sum[2][best] / count[best];

	// pass 2: ink in rows and in cells
	const cw = Math.max(3, Math.round((y1 - y0) * 0.43)); // about half an em: a line box is a little over one em tall
	const cells = Math.ceil((x1 - x0) / cw);
	const cellInk = new Uint8Array(cells);
	const cellSeen = new Uint8Array(cells);
	let rowsSeen = 0, rowsInk = 0, inkPixels = 0;

	for (let y = y0; y < y1; y++) {
		let rowSeen = false, rowInk = false;
		let i = (y * W + x0) * 4;

		for (let x = x0; x < x1; x++, i += 4) {
			if (masks.length && masked(x, y)) continue;
			const cell = ((x - x0) / cw) | 0;

			rowSeen = true; cellSeen[cell] = 1;

			if (Math.abs(d[i] - p0) > range || Math.abs(d[i + 1] - p1) > range || Math.abs(d[i + 2] - p2) > range) { rowInk = true; cellInk[cell] = 1; inkPixels++; }
		}

		if (rowSeen) rowsSeen++;
		if (rowInk) rowsInk++;
	}

	if (!rowsSeen) return null;
	if (opts.short) return inkPixels > 0;

	let cellsSeen = 0, cellsInk = 0, gap = 0, longest = 0;

	for (let k = 0; k < cells; k++) {
		if (!cellSeen[k]) { gap = 0; continue; }
		cellsSeen++;

		if (cellInk[k]) { cellsInk++; gap = 0; } else { gap++; if (gap > longest) longest = gap; }
	}

	return rowsInk / rowsSeen >= MIN_ROWS && cellsInk / cellsSeen >= MIN_CELLS && longest <= MAX_GAP;
}

/** The words of the parts that `keep` accepts, as lines: a new line at each { k: 'n' }, a link's host after its words when some of them were kept. */
function assemble(parts, keep, cap = WORD_CAP) {
	const lines = [];
	let cur = '';
	let linkKept = false;
	let total = 0;
	let cut = false;
	const flush = () => {
		const text = cur.replace(/ +/g, ' ').trim();

		cur = '';
		if (text) { lines.push(text); total += Array.from(text).length + 1; }
	};

	for (let i = 0; i < parts.length; i++) {
		const p = parts[i];

		if (total > cap) { cut = true; break; }

		if (p.k === 'n') flush();
		else if (p.k === 'lo') linkKept = false;
		else if (p.k === 'sp') { if (cur && !/ $/.test(cur)) cur += ' '; }
		else if (p.k === 'h') { if (linkKept && p.v) cur += ` (${p.v})`; }
		else if (p.k === 't' && keep(p, i)) { cur += p.v; linkKept = true; }
	}

	flush();
	let text = lines.join('\n');

	if (Array.from(text).length > cap) { text = Array.from(text).slice(0, cap).join(''); cut = true; }

	return { cut, text };
}

/**
 * Keeps the text runs that really show text, in EVERY capture. `sets` is one { view, page } (or a list of them, taken apart in time): `view` the capture of the window, `page`
 * the capture of the page from the top (whole page only). A run whose box is `fx` (fixed to the window) is checked in the window capture; any other run in the page capture at its
 * page position (window position plus scrollX/scrollY) AND, when it lies inside the window, in the window capture as well: the two must agree. If they ever do not (the page capture
 * says text where the window capture shows none) the page capture is not trusted and the runs that only it could judge are dropped (it makes the page resize, which a page can use).
 * A run with a box outside what was captured, or past the cap on boxes, cannot be checked: it is DROPPED and counted as unverified. `opts.mask` lists the layer's own artwork
 * (rects in window CSS px). Gives { text, cut, dropped, unverified, checked, suspect }.
 */
function verifyParts(parts, sets, opts = {}) {
	const list = Array.isArray(sets) ? sets : [sets];
	const maxRects = opts.maxRects || MAX_RECTS;
	const range = opts.range || FLAT_RANGE;
	const scrollX = opts.scrollX || 0;
	const scrollY = opts.scrollY || 0;
	const mask = opts.mask || [];
	let checked = 0;
	let dropped = 0;
	let unverified = 0;
	let suspect = false;
	const verdict = new Map();
	const inside = (box, f) => box.l >= (f.ox || 0) - 0.5 && box.t >= (f.oy || 0) - 0.5 && box.r <= (f.ox || 0) + f.cssW + 0.5 && box.b <= (f.oy || 0) + f.cssH + 0.5;
	const isShort = (p) => p && p.k === 't' && Array.from(String(p.v).trim()).length <= SHORT_RUN;
	// the text piece next to part i on the same line (no line break between), or null
	const neighbour = (i, step) => { for (let j = i + step; j >= 0 && j < parts.length; j += step) { if (parts[j].k === 'n') return null; if (parts[j].k === 't') return parts[j]; } return null; };
	// a LONE short run (a full stop after a link, a bullet) needs only some ink; a short run touching another short run is a decoy (hidden words split into 2-character spans with a dot or underline each) and takes the full test
	const lone = (i) => isShort(parts[i]) && !isShort(neighbour(i, -1)) && !isShort(neighbour(i, 1));
	const readable = (f, box, shift, p, i) => regionReadable(f, box, { mask: mask.map((m) => ({ b: m.b + shift.y, l: m.l + shift.x, r: m.r + shift.x, t: m.t + shift.y })), range, short: lone(i) });

	parts.forEach((p, i) => {
		if (p.k !== 't') return;
		const rects = Array.isArray(p.rects) ? p.rects : [];
		const fail = (why) => { if (why === 'unverified') unverified++; else dropped++; verdict.set(i, false); };

		if (!rects.length) return fail('unverified');

		for (const set of list) {
			const useView = p.fx || !set.page;
			const main = useView ? set.view : set.page;

			if (!main) return fail('unverified');

			for (const r of rects) {
				const shift = useView ? { x: 0, y: 0 } : { x: scrollX, y: scrollY };
				const box = { b: r.b + shift.y, l: r.l + shift.x, r: r.r + shift.x, t: r.t + shift.y };

				if (!inside(box, main)) return fail('unverified');
				if (checked >= maxRects) return fail('unverified');
				checked++;
				const mine = readable(main, box, shift, p, i);

				if (mine === null) return fail('unverified'); // under the layer's own artwork: cannot be judged
				if (!mine) return fail('dropped');

				// the window capture must agree for what lies inside the window
				if (!useView && set.view) {
					const wbox = { b: r.b, l: r.l, r: r.r, t: r.t };

					if (inside(wbox, set.view)) {
						checked++;
						const seenInWindow = readable(set.view, wbox, { x: 0, y: 0 }, p, i);

						if (seenInWindow === false) { suspect = true; return fail('dropped'); }
						if (seenInWindow === null) return fail('unverified');
					}
				}
			}
		}

		verdict.set(i, true);
	});

	// the page capture disagreed with the window capture once: it is not trusted for runs that only it judged (below the window)
	if (suspect) {
		parts.forEach((p, i) => {
			if (p.k !== 't' || verdict.get(i) !== true || p.fx) return;
			const rects = Array.isArray(p.rects) ? p.rects : [];
			const first = list.find((s) => s.view);

			if (!first || !rects.every((r) => inside({ b: r.b, l: r.l, r: r.r, t: r.t }, first.view))) { verdict.set(i, false); unverified++; }
		});
	}

	const out = assemble(parts, (p, i) => verdict.get(i) === true);

	return { checked, cut: out.cut, dropped, suspect, text: out.text, unverified };
}

module.exports = { FLAT_RANGE, MAX_RECTS, assemble, regionReadable, verifyParts };
