'use strict';
// "What is painted decides" (docs/plans/pick-on-live-page.md, S4b final design): desktop/browser/pixels.js. A text run is kept only when the region of its line boxes is NOT flat in
// the capture. Pure: synthetic bitmaps, no Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FLAT_RANGE, assemble, regionFlat, verifyParts } = require('../browser/pixels');

/** A w x h BGRA bitmap filled with one grey, with helpers to paint boxes. */
function bitmap(w, h, grey = 255) {
	const data = Buffer.alloc(w * h * 4, grey);
	const paint = (x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255; } };

	return { data, h, paint, w };
}
const frame = (b, extra = {}) => ({ cssH: b.h, cssW: b.w, data: b.data, height: b.h, ox: 0, oy: 0, width: b.w, ...extra });
const t = (v, l, tp, r, bt, extra = {}) => ({ k: 't', rects: [{ b: bt, l, r, t: tp }], v, ...extra });

test('a flat white region is flat; a region with a dark pixel is not', () => {
	const b = bitmap(100, 50);

	assert.equal(regionFlat(frame(b), { b: 30, l: 10, r: 90, t: 10 }), true);
	b.paint(40, 18, 42, 22, 0);
	assert.equal(regionFlat(frame(b), { b: 30, l: 10, r: 90, t: 10 }), false);
});

test('the threshold: a difference at or under the range is flat, over it is not (near-invisible text is dropped, #777 on white is kept)', () => {
	const near = bitmap(100, 50, 255);

	near.paint(40, 18, 60, 22, 255 - FLAT_RANGE);
	assert.equal(regionFlat(frame(near), { b: 30, l: 10, r: 90, t: 10 }), true);
	const more = bitmap(100, 50, 255);

	more.paint(40, 18, 60, 22, 255 - FLAT_RANGE - 6);
	assert.equal(regionFlat(frame(more), { b: 30, l: 10, r: 90, t: 10 }), false);
	const grey = bitmap(100, 50, 255);

	grey.paint(40, 18, 60, 22, 0x77);
	assert.equal(regionFlat(frame(grey), { b: 30, l: 10, r: 90, t: 10 }), false);
});

test('the box is read inside, inset by one pixel: an edge line next to the box does not count as text', () => {
	const b = bitmap(100, 50);

	b.paint(10, 9, 90, 10, 0); // a dark line just above the box
	b.paint(9, 10, 10, 30, 0); // and just left of it
	assert.equal(regionFlat(frame(b), { b: 30, l: 10, r: 90, t: 10 }), true);
});

test('device pixels: a frame at 2x reads the same box', () => {
	const b = bitmap(200, 100);

	b.paint(80, 36, 84, 44, 0);
	assert.equal(regionFlat(frame(b, { cssH: 50, cssW: 100 }), { b: 30, l: 10, r: 90, t: 10 }), false);
	assert.equal(regionFlat(frame(b, { cssH: 50, cssW: 100 }), { b: 30, l: 38, r: 90, t: 10 }), false);
	assert.equal(regionFlat(frame(b, { cssH: 50, cssW: 100 }), { b: 30, l: 10, r: 38, t: 10 }), true);
});

test('verifyParts keeps the runs that show something and drops the flat ones, in order', () => {
	const b = bitmap(200, 100);

	b.paint(20, 12, 60, 18, 0); // "Shown" has ink
	const parts = [t('Shown', 10, 8, 80, 28), { k: 'n' }, t('Hidden', 10, 48, 80, 68)];
	const out = verifyParts(parts, { page: null, view: frame(b) });

	assert.equal(out.text, 'Shown');
	assert.equal(out.dropped, 1);
	assert.equal(out.unverified, 0);
});

test('every line box of a run must show something: one flat line drops the run', () => {
	const b = bitmap(200, 100);

	b.paint(20, 12, 60, 18, 0);
	const run = { k: 't', rects: [{ b: 28, l: 10, r: 80, t: 8 }, { b: 68, l: 10, r: 80, t: 48 }], v: 'two lines' };

	assert.equal(verifyParts([run], { page: null, view: frame(b) }).text, '');
});

test('a run with a box outside what was captured is dropped and counted as unverified (never sent unchecked)', () => {
	const b = bitmap(200, 100, 255);

	b.paint(0, 0, 200, 100, 0);
	b.paint(20, 12, 60, 18, 255);
	const out = verifyParts([t('Below', 10, 80, 80, 120)], { page: null, view: frame(b) });

	assert.equal(out.text, '');
	assert.equal(out.unverified, 1);
});

test('fixed parts are checked in the window capture; other parts in the page capture at their page position', () => {
	const view = bitmap(200, 100);
	const pg = bitmap(200, 400);

	view.paint(20, 12, 60, 18, 0); // ink in the window capture at the top
	pg.paint(20, 312, 60, 318, 0); // ink in the page capture at y 300
	const parts = [t('Header', 10, 8, 80, 28, { fx: true }), t('Down', 10, 308, 80, 328)];
	const out = verifyParts(parts, { page: frame(pg), view: frame(view) });

	assert.equal(out.text, 'Header\nDown'.replace('\n', ''), JSON.stringify(out));
});

test('links: the host is added only when some words of the link were kept', () => {
	const b = bitmap(200, 100);

	b.paint(20, 12, 60, 18, 0);
	const kept = [{ k: 'lo' }, t('the docs', 10, 8, 80, 28), { k: 'h', v: 'docs.example.org' }];
	const hidden = [{ k: 'lo' }, t('secret', 10, 48, 80, 68), { k: 'h', v: 'evil.example' }];

	assert.equal(verifyParts(kept, { page: null, view: frame(b) }).text, 'the docs (docs.example.org)');
	assert.equal(verifyParts(hidden, { page: null, view: frame(b) }).text, '');
});

test('the number of boxes checked is capped: beyond it runs are unverified (fail closed)', () => {
	const b = bitmap(200, 100);

	b.paint(0, 0, 200, 100, 0);
	b.paint(0, 0, 200, 100, 255);
	b.paint(20, 12, 60, 18, 0);
	const parts = Array.from({ length: 10 }, (_, i) => t(`w${i}`, 10, 8, 80, 28));
	const out = verifyParts(parts, { page: null, view: frame(b) }, { maxRects: 4 });

	assert.equal(out.unverified, 6);
	assert.equal(out.text.split('\n').length <= 1, true);
});

test('assemble: lines at block ends, spaces kept between inline pieces, capped with a cut flag', () => {
	const out = assemble([{ k: 't', v: 'Built the ' }, { k: 't', v: 'billing' }, { k: 't', v: ' service.' }, { k: 'n' }, { k: 't', v: 'Second' }], () => true, 4000);

	assert.equal(out.text, 'Built the billing service.\nSecond');
	const long = assemble([{ k: 't', v: 'w '.repeat(5000) }], () => true, 4000);

	assert.equal(Array.from(long.text).length <= 4000, true);
	assert.equal(long.cut, true);
});

test('a flat frame with no pixels at all (a failed capture) drops everything and says so', () => {
	const out = verifyParts([t('x', 10, 8, 80, 28)], { page: null, view: null });

	assert.equal(out.text, '');
	assert.equal(out.unverified, 1);
});
