// The ask toolbar's and the comment box's arithmetic (desktop/browser/toolbar-place.js): the default spot, clamping on every edge, saved fractions, the nudge off the comment box, and where the comment box goes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { GAP, MARGIN, clampSpot, defaultSpot, fitWidth, fits, fromFractions, nudgeClear, overlaps, pageRectToWindow, popoverPlace, readFractions, toFractions } = require('../browser/toolbar-place');

const area = { x: 100, y: 200, width: 800, height: 500 };
const bar = { width: 400, height: 44 };

test('the default spot is centred, GAP above the bottom edge', () => {
	assert.deepEqual(defaultSpot(area, bar), { x: 300, y: 200 + 500 - GAP - 44 });
});

test('the default spot follows the chat zoom (gap and margin are CSS px, the box is already in window px)', () => {
	const s = defaultSpot(area, { width: 600, height: 66 }, 1.5);

	assert.equal(s.y, 700 - 24 - 66);
	assert.equal(s.x, 200);
});

test('a spot is clamped inside the area with MARGIN on all four edges', () => {
	assert.deepEqual(clampSpot(area, bar, { x: -5000, y: 300 }), { x: 100 + MARGIN, y: 300 });
	assert.deepEqual(clampSpot(area, bar, { x: 5000, y: 300 }), { x: 900 - MARGIN - 400, y: 300 });
	assert.deepEqual(clampSpot(area, bar, { x: 300, y: -5000 }), { x: 300, y: 200 + MARGIN });
	assert.deepEqual(clampSpot(area, bar, { x: 300, y: 5000 }), { x: 300, y: 700 - MARGIN - 44 });
});

test('never above the area: the address bar is above it, so a drag over the bar stops at the area\'s top edge', () => {
	assert.equal(clampSpot(area, bar, { x: 300, y: 50 }).y, 200 + MARGIN);
});

test('a toolbar wider than the room is centred on it', () => {
	const narrow = { x: 0, y: 0, width: 300, height: 400 };

	assert.equal(clampSpot(narrow, { width: 320, height: 44 }, { x: 0, y: 100 }).x, -10);
});

test('fractions: the centre in proportion, round-trip, and re-clamped when the area shrinks', () => {
	const spot = { x: 400, y: 400 };
	const fr = toFractions(area, bar, spot);

	assert.deepEqual(fromFractions(area, bar, fr), spot);
	assert.deepEqual(fromFractions({ x: 0, y: 0, width: 320, height: 300 }, bar, { fx: 1, fy: 1 }), { x: 320 - MARGIN - 400 < MARGIN ? (320 - 400) / 2 : 0, y: 300 - MARGIN - 44 });
	const small = fromFractions({ x: 0, y: 0, width: 600, height: 300 }, bar, { fx: 0.97, fy: 0.97 });

	assert.ok(small.x + 400 <= 600 - MARGIN && small.y + 44 <= 300 - MARGIN);
});

test('a saved spot that is not two numbers from 0 to 1 is the default spot', () => {
	for (const bad of [null, undefined, {}, { fx: 2, fy: 0.5 }, { fx: 0.5, fy: -1 }, { fx: NaN, fy: 0.5 }, { fx: '0.5', fy: 0.5 }]) {
		assert.deepEqual(fromFractions(area, bar, bad), defaultSpot(area, bar), JSON.stringify(bad));
		assert.equal(readFractions(bad), null);
	}

	assert.deepEqual(readFractions({ fx: 0.25, fy: 0.75, extra: 1 }), { fx: 0.25, fy: 0.75 });
});

test('a live area under 88 px (CSS) hides the toolbar, and it is measured at the chat zoom', () => {
	assert.equal(fits({ x: 0, y: 0, width: 300, height: 87 }), false);
	assert.equal(fits({ x: 0, y: 0, width: 300, height: 88 }), true);
	assert.equal(fits({ x: 0, y: 0, width: 300, height: 100 }, 1.5), false);
	assert.equal(fits(null), false);
});

test('width is the natural width, at most the area minus the margins', () => {
	assert.equal(fitWidth(500, 800), 500);
	assert.equal(fitWidth(500, 320), 304);
	assert.equal(fitWidth(500, 4), 0);
});

test('a drop on the comment box is nudged clear, the least it takes, and stays inside the area', () => {
	const avoid = { x: 300, y: 560, width: 360, height: 90 };
	const spot = { x: 320, y: 600 };
	const out = nudgeClear(area, bar, spot, avoid);

	assert.equal(overlaps({ ...out, ...bar }, avoid), false);
	assert.ok(out.x >= 100 + MARGIN && out.y >= 200 + MARGIN && out.y + 44 <= 700 - MARGIN);
	assert.deepEqual(nudgeClear(area, bar, { x: 150, y: 220 }, avoid), { x: 150, y: 220 }, 'nothing covered: unchanged');
	assert.deepEqual(nudgeClear(area, bar, spot, null), spot);
});

test('the comment box goes under the element, its left edge on the element\'s', () => {
	const p = popoverPlace(area, { x: 300, y: 300, width: 200, height: 30 }, { width: 360, height: 90 });

	assert.deepEqual(p, { x: 300, y: 338, side: 'below' });
});

test('it flips above when there is no room below, and is clamped on the right edge', () => {
	const flip = popoverPlace(area, { x: 700, y: 600, width: 150, height: 40 }, { width: 360, height: 90 });

	assert.equal(flip.side, 'above');
	assert.equal(flip.y, 600 - 8 - 90);
	assert.equal(flip.x, 900 - MARGIN - 360);
});

test('over the element when neither side has room, and hidden when the element is not in the area or the box cannot fit', () => {
	const tall = { x: 120, y: 205, width: 700, height: 490 };

	assert.equal(popoverPlace(area, tall, { width: 360, height: 90 }).side, 'over');
	assert.equal(popoverPlace(area, { x: 0, y: 0, width: 50, height: 50 }, { width: 360, height: 90 }), null);
	assert.equal(popoverPlace(area, { x: 300, y: 300, width: 10, height: 10 }, { width: 900, height: 90 }), null);
	assert.equal(popoverPlace(area, { x: NaN, y: 300, width: 10, height: 10 }, { width: 100, height: 90 }), null);
});

test('the comment box avoids the toolbar: it takes the other side, or is placed anyway when both are covered', () => {
	const anchor = { x: 300, y: 400, width: 200, height: 30 };
	const toolbar = { x: 280, y: 440, width: 400, height: 44 };
	const p = popoverPlace(area, anchor, { width: 360, height: 90 }, toolbar);

	assert.equal(p.side, 'above');
	assert.equal(overlaps({ x: p.x, y: p.y, width: 360, height: 90 }, toolbar), false);
});

test('zoom: sizes and gaps scale with the chat zoom', () => {
	const p = popoverPlace(area, { x: 300, y: 300, width: 200, height: 30 }, { width: 540, height: 135 }, null, 1.5);

	assert.equal(p.y, 330 + 12);
});

test('a page rectangle becomes a window rectangle at zoom 0.8, 1 and 1.5; bad numbers are nothing', () => {
	const view = { x: 100, y: 200, width: 800, height: 500 };
	const r = { l: 10, t: 20, r: 110, b: 60 };

	assert.deepEqual(pageRectToWindow(r, 1, view), { x: 110, y: 220, width: 100, height: 40 });
	assert.deepEqual(pageRectToWindow(r, 1.5, view), { x: 115, y: 230, width: 150, height: 60 });
	assert.deepEqual(pageRectToWindow(r, 0.8, view), { x: 108, y: 216, width: 80, height: 32 });
	assert.equal(pageRectToWindow({ ...r, l: NaN }, 1, view), null);
	assert.equal(pageRectToWindow(r, 0, view), null);
	assert.equal(pageRectToWindow(null, 1, view), null);
});
