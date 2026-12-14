'use strict';
// "What is painted" (docs/plans/pick-on-live-page.md, S4b final design): desktop/browser/pixels.js. A text run is kept only when each of its line boxes shows TEXT-LIKE ink in the
// capture: ink (pixels more than FLAT_RANGE from the region's dominant colour) in at least 30% of the box's rows, in at least 60% of its ~0.5em cells, and no stretch of more than 3
// empty cells. A flat region, a dot, a line through it, a stripe behind it, a cover over part of it all fail. Pure: synthetic bitmaps, no Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FLAT_RANGE, assemble, regionReadable, verifyParts } = require('../browser/pixels');

/** A w x h BGRA bitmap filled with one grey, with helpers to paint boxes and text-like ink. */
function bitmap(w, h, grey = 255) {
	const data = Buffer.alloc(w * h * 4, grey);
	const paint = (x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255; } };
	// text-like ink in a line box: 2px strokes every 4px over the middle 60% of its rows
	const text = (x0, y0, x1, y1, v = 0) => { const pad = Math.round((y1 - y0) * 0.2); for (let x = x0 + 1; x < x1 - 1; x += 4) paint(x, y0 + pad, Math.min(x + 2, x1), y1 - pad, v); };

	return { data, h, paint, text, w };
}
const frame = (b, extra = {}) => ({ cssH: b.h, cssW: b.w, data: b.data, height: b.h, ox: 0, oy: 0, width: b.w, ...extra });
const t = (v, l, tp, r, bt, extra = {}) => ({ k: 't', rects: [{ b: bt, l, r, t: tp }], v, ...extra });
const BOX = { b: 30, l: 10, r: 150, t: 10 };

test('text-like ink is readable; a flat region is not', () => {
	const b = bitmap(200, 50);

	assert.equal(regionReadable(frame(b), BOX), false);
	b.text(10, 10, 150, 30);
	assert.equal(regionReadable(frame(b), BOX), true);
});

test('decoys do not make a region readable: a dot, a line through it, a stripe', () => {
	const dot = bitmap(200, 50);

	dot.paint(60, 18, 62, 20, 0);
	assert.equal(regionReadable(frame(dot), BOX), false, 'a 2x2 dot');
	const line = bitmap(200, 50);

	line.paint(10, 19, 150, 21, 0);
	assert.equal(regionReadable(frame(line), BOX), false, 'a 2px line through the box');
	const stripe = bitmap(200, 50);

	stripe.paint(80, 10, 82, 30, 0);
	assert.equal(regionReadable(frame(stripe), BOX), false, 'a 2px vertical stripe');
	const top = bitmap(200, 50);

	top.paint(10, 10, 150, 12, 0);
	assert.equal(regionReadable(frame(top), BOX), false, 'a 2px band at the top');
});

test('a cover over part of the line: text on the left, flat on the right (or in the middle) is not readable', () => {
	const right = bitmap(200, 50);

	right.text(10, 10, 80, 30);
	assert.equal(regionReadable(frame(right), BOX), false, 'the right 50% is flat');
	const middle = bitmap(200, 50);

	middle.text(10, 10, 50, 30);
	middle.text(110, 10, 150, 30);
	assert.equal(regionReadable(frame(middle), BOX), false, 'a flat gap in the middle');
});

test('the dominant colour is the paper: light text on dark, dark text on a gradient or a photo-like backdrop are readable', () => {
	const dark = bitmap(200, 50, 20);

	dark.text(10, 10, 150, 30, 255);
	assert.equal(regionReadable(frame(dark), BOX), true);
	const grad = bitmap(200, 50);

	for (let x = 0; x < 200; x++) grad.paint(x, 0, x + 1, 50, 230 - Math.round(x / 8)); // a gentle gradient
	grad.text(10, 10, 150, 30, 30);
	assert.equal(regionReadable(frame(grad), BOX), true);
});

test('the threshold: near-invisible text (a difference at or under the range) is not readable, #777 on white is', () => {
	const near = bitmap(200, 50);

	near.text(10, 10, 150, 30, 255 - FLAT_RANGE);
	assert.equal(regionReadable(frame(near), BOX), false);
	const grey = bitmap(200, 50);

	grey.text(10, 10, 150, 30, 0x77);
	assert.equal(regionReadable(frame(grey), BOX), true);
});

test('small text (13px, a 16px box) and a thin one-line run are still readable', () => {
	const b = bitmap(200, 30);

	b.text(10, 8, 150, 24, 0x55);
	assert.equal(regionReadable(frame(b), { b: 24, l: 10, r: 150, t: 8 }), true);
});

test('the box is read inside, inset by one pixel: an edge line next to the box does not count as text', () => {
	const b = bitmap(200, 50);

	b.paint(10, 9, 150, 10, 0);
	b.paint(9, 10, 10, 30, 0);
	assert.equal(regionReadable(frame(b), BOX), false);
});

test('device pixels: a frame at 2x reads the same box', () => {
	const b = bitmap(400, 100);

	b.text(20, 20, 300, 60);
	assert.equal(regionReadable(frame(b, { cssH: 50, cssW: 200 }), BOX), true);
	assert.equal(regionReadable(frame(bitmap(400, 100), { cssH: 50, cssW: 200 }), BOX), false);
});

test('layer artwork is left out: ink that is only under a masked rectangle does not count, and text around it still reads', () => {
	const art = bitmap(200, 50);

	art.paint(60, 10, 90, 30, 0); // a bubble over a flat run
	assert.equal(regionReadable(frame(art), BOX, { mask: [{ b: 30, l: 55, r: 95, t: 5 }] }), false);
	const around = bitmap(200, 50);

	around.text(10, 10, 150, 30);
	around.paint(60, 10, 90, 30, 0); // the bubble is drawn over the text
	assert.equal(regionReadable(frame(around), BOX, { mask: [{ b: 30, l: 55, r: 95, t: 5 }] }), true);
});

test('a box wholly under layer artwork cannot be judged (null), and a box outside the picture is flat', () => {
	const b = bitmap(200, 50);

	b.text(10, 10, 150, 30);
	assert.equal(regionReadable(frame(b), BOX, { mask: [{ b: 40, l: 0, r: 200, t: 0 }] }), null);
});

test('verifyParts keeps the runs that show text and drops the others, in order', () => {
	const b = bitmap(300, 100);

	b.text(10, 8, 150, 28);
	const out = verifyParts([t('Shown', 10, 8, 150, 28), { k: 'n' }, t('Hidden', 10, 48, 150, 68)], { page: null, view: frame(b) });

	assert.equal(out.text, 'Shown');
	assert.equal(out.dropped, 1);
	assert.equal(out.unverified, 0);
});

test('every line box of a run must show text: one flat line drops the run', () => {
	const b = bitmap(300, 100);

	b.text(10, 8, 150, 28);
	const run = { k: 't', rects: [{ b: 28, l: 10, r: 150, t: 8 }, { b: 68, l: 10, r: 150, t: 48 }], v: 'two lines' };

	assert.equal(verifyParts([run], { page: null, view: frame(b) }).text, '');
});

test('two captures: a run is kept only when BOTH show it (a page that blanks its words for one of them does not get them out)', () => {
	const a = bitmap(300, 100);
	const c = bitmap(300, 100);

	a.text(10, 8, 150, 28);
	c.text(10, 8, 150, 28);
	c.paint(0, 40, 300, 100, 255);
	const parts = [t('Both', 10, 8, 150, 28), { k: 'n' }, t('OnlyFirst', 10, 48, 150, 68)];

	a.text(10, 48, 150, 68);
	const out = verifyParts(parts, [{ page: null, view: frame(a) }, { page: null, view: frame(c) }]);

	assert.equal(out.text, 'Both');
	assert.equal(out.dropped, 1);
});

test('a run with a box outside what was captured is dropped and counted as unverified (never sent unchecked)', () => {
	const b = bitmap(200, 100, 0);
	const out = verifyParts([t('Below', 10, 80, 80, 120)], { page: null, view: frame(b) });

	assert.equal(out.text, '');
	assert.equal(out.unverified, 1);
});

test('fixed parts are checked in the window capture; other parts in the page capture at their page position', () => {
	const view = bitmap(300, 100);
	const pg = bitmap(300, 400);

	view.text(10, 8, 150, 28);
	pg.text(10, 308, 150, 328);
	const out = verifyParts([t('Header', 10, 8, 150, 28, { fx: true }), t('Down', 10, 308, 150, 328)], { page: frame(pg), view: frame(view) });

	assert.equal(out.text, 'HeaderDown', JSON.stringify(out));
});

test('very short runs (one or two characters) need only some ink, so a lone full stop or a bullet is kept', () => {
	const b = bitmap(300, 100);

	b.paint(12, 20, 14, 23, 0);
	assert.equal(verifyParts([t('.', 10, 8, 16, 28)], { page: null, view: frame(b) }).text, '.');
	assert.equal(verifyParts([t('.', 100, 48, 106, 68)], { page: null, view: frame(b) }).text, '');
});

test('hidden words split into 2-character pieces are a decoy: neighbouring short runs each need real text ink, a dot or dotted underline does not make them readable', () => {
	const b = bitmap(300, 100);

	// each 2-character piece sits over a 1px dot (the decoy) in a white region
	const pieces = ['SE', 'CR', 'ET', 'X'].map((v, k) => { b.paint(10 + k * 20 + 3, 20, 10 + k * 20 + 4, 21, 0); return t(v, 10 + k * 20, 8, 28 + k * 20, 28); });

	assert.equal(verifyParts(pieces, { page: null, view: frame(b) }).text, '', 'dotted decoys: dropped');
	// the same pieces with a break between them are lone short runs again (each is a line of its own): they keep the some-ink rule
	const lines = [];

	pieces.forEach((p, k) => { if (k) lines.push({ k: 'n' }); lines.push(p); });
	assert.notEqual(verifyParts(lines, { page: null, view: frame(b) }).text, '', 'one per line: lone short runs keep the some-ink rule');
	// real 2-character pieces drawn with text ink next to each other are kept
	const real = bitmap(300, 100);

	['SE', 'CR', 'ET'].forEach((v, k) => real.text(10 + k * 20, 8, 28 + k * 20, 28));
	assert.equal(verifyParts(['SE', 'CR', 'ET'].map((v, k) => t(v, 10 + k * 20, 8, 28 + k * 20, 28)), { page: null, view: frame(real) }).text, 'SECRET', 'real text is kept');
});

test('links: the host is added only when some words of the link were kept', () => {
	const b = bitmap(300, 100);

	b.text(10, 8, 150, 28);
	const kept = [{ k: 'lo' }, t('the docs', 10, 8, 150, 28), { k: 'h', v: 'docs.example.org' }];
	const hidden = [{ k: 'lo' }, t('secret', 10, 48, 150, 68), { k: 'h', v: 'evil.example' }];

	assert.equal(verifyParts(kept, { page: null, view: frame(b) }).text, 'the docs (docs.example.org)');
	assert.equal(verifyParts(hidden, { page: null, view: frame(b) }).text, '');
});

test('the number of boxes checked is capped: beyond it runs are unverified (fail closed)', () => {
	const b = bitmap(300, 100);

	b.text(10, 8, 150, 28);
	const out = verifyParts(Array.from({ length: 10 }, (_, i) => t(`w${i}`, 10, 8, 150, 28)), { page: null, view: frame(b) }, { maxRects: 4 });

	assert.equal(out.unverified, 6);
});

test('assemble: lines at block ends, spaces kept between inline pieces, capped with a cut flag', () => {
	const out = assemble([{ k: 't', v: 'Built the ' }, { k: 't', v: 'billing' }, { k: 't', v: ' service.' }, { k: 'n' }, { k: 't', v: 'Second' }], () => true, 4000);

	assert.equal(out.text, 'Built the billing service.\nSecond');
	const long = assemble([{ k: 't', v: 'w '.repeat(5000) }], () => true, 4000);

	assert.equal(Array.from(long.text).length <= 4000, true);
	assert.equal(long.cut, true);
});

test('no capture at all (a failed one) drops everything and says so', () => {
	const out = verifyParts([t('x', 10, 8, 80, 28)], { page: null, view: null });

	assert.equal(out.text, '');
	assert.equal(out.unverified, 1);
});

test('the page capture is not trusted once it disagrees with the window capture: a run it alone judged (below the window) is dropped', () => {
	const view = bitmap(300, 100);
	const pg = bitmap(300, 400);

	pg.text(10, 8, 150, 28); // the page capture says there is text at the top (the window capture shows none: the page blanked it for the window)
	pg.text(10, 308, 150, 328);
	const parts = [t('Top', 10, 8, 150, 28), { k: 'n' }, t('Below', 10, 308, 150, 328)];
	const out = verifyParts(parts, { page: frame(pg), view: frame(view) });

	assert.equal(out.suspect, true);
	assert.equal(out.text, '');
});

test('page and window captures that agree keep the words below the window', () => {
	const view = bitmap(300, 100);
	const pg = bitmap(300, 400);

	view.text(10, 8, 150, 28);
	pg.text(10, 8, 150, 28);
	pg.text(10, 308, 150, 328);
	const out = verifyParts([t('Top', 10, 8, 150, 28), { k: 'n' }, t('Below', 10, 308, 150, 328)], { page: frame(pg), view: frame(view) });

	assert.equal(out.suspect, false);
	assert.equal(out.text, 'Top\nBelow');
});
