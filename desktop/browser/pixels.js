// What is PAINTED decides (docs/plans/pick-on-live-page.md, S4b final design). The pick layer lists the text runs of a block or a page with the boxes of their lines, using only
// geometric rules (display, size, clipping, the window). This module keeps a run only when the region of EVERY one of its line boxes shows something readable in a capture of
// the page: a region that is flat (all its pixels within FLAT_RANGE of each other) has nothing readable painted in it, whatever hid the words (opacity, the same colour, a
// cover of any kind, a mask, a blend, a dialog, a popover, a backdrop, a border-image, an svg ...). Text that is really drawn always has anti-aliased pixels that differ.
// Pure: bitmaps in, words out. The capture itself is the controller's (webContents.capturePage, or the existing whole-page capture).

const FLAT_RANGE = 24; // the largest per-channel difference (of 255) a region may have and still count as flat
const MAX_RECTS = 3000; // line boxes checked in one read; the rest are unverified (fail closed)
const WORD_CAP = 4000;

/**
 * A frame is { data (BGRA or RGBA, 4 bytes a pixel), width, height (pixels), cssW, cssH (the page area it shows, CSS px), ox, oy (CSS px of its top left) }.
 * Whether the box { l, t, r, b } (CSS px, in the same space as the frame) is flat: the box is read inside, inset by one CSS pixel.
 */
function regionFlat(frame, box, range = FLAT_RANGE) {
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

	if (x1 <= x0 || y1 <= y0) return true; // nothing of it is in the picture

	const d = frame.data;
	let lo0 = 255, lo1 = 255, lo2 = 255, hi0 = 0, hi1 = 0, hi2 = 0;

	for (let y = y0; y < y1; y++) {
		let i = (y * frame.width + x0) * 4;

		for (let x = x0; x < x1; x++, i += 4) {
			const a = d[i], b = d[i + 1], c = d[i + 2];

			if (a < lo0) lo0 = a; else if (a > hi0) hi0 = a;
			if (b < lo1) lo1 = b; else if (b > hi1) hi1 = b;
			if (c < lo2) lo2 = c; else if (c > hi2) hi2 = c;
		}

		if (hi0 - lo0 > range || hi1 - lo1 > range || hi2 - lo2 > range) return false;
	}

	return !(hi0 - lo0 > range || hi1 - lo1 > range || hi2 - lo2 > range);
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
 * Keeps the text runs that really show something. `frames` is { view, page }: the capture of the window (what is on screen now) and, for a whole page, the capture of the page
 * from the top. A run whose box is `fx` (inside something fixed to the window) is checked in the window capture; every other run in the page capture at its page position
 * (its window position plus `scrollX`, `scrollY`), or in the window capture when there is no page capture. A run with a box outside what was captured, or past the cap on boxes,
 * cannot be checked: it is DROPPED and counted as unverified. Gives { text, cut, dropped, unverified, checked }.
 */
function verifyParts(parts, frames, opts = {}) {
	const maxRects = opts.maxRects || MAX_RECTS;
	const range = opts.range || FLAT_RANGE;
	const scrollX = opts.scrollX || 0;
	const scrollY = opts.scrollY || 0;
	let checked = 0;
	let dropped = 0;
	let unverified = 0;
	const verdict = new Map();

	parts.forEach((p, i) => {
		if (p.k !== 't') return;
		const frame = p.fx || !frames.page ? frames.view : frames.page;
		const shift = p.fx || !frames.page ? { x: 0, y: 0 } : { x: scrollX, y: scrollY };
		const rects = Array.isArray(p.rects) ? p.rects : [];

		if (!frame || !rects.length) { unverified++; return verdict.set(i, false); }

		for (const r of rects) {
			const box = { b: r.b + shift.y, l: r.l + shift.x, r: r.r + shift.x, t: r.t + shift.y };
			const ox = frame.ox || 0;
			const oy = frame.oy || 0;

			// not wholly inside the picture: it was never looked at
			if (box.l < ox - 0.5 || box.t < oy - 0.5 || box.r > ox + frame.cssW + 0.5 || box.b > oy + frame.cssH + 0.5) { unverified++; return verdict.set(i, false); }
			if (checked >= maxRects) { unverified++; return verdict.set(i, false); }
			checked++;
			if (regionFlat(frame, box, range)) { dropped++; return verdict.set(i, false); }
		}

		verdict.set(i, true);
	});

	const out = assemble(parts, (p, i) => verdict.get(i) === true);

	return { checked, cut: out.cut, dropped, text: out.text, unverified };
}

module.exports = { FLAT_RANGE, MAX_RECTS, assemble, regionFlat, verifyParts };
