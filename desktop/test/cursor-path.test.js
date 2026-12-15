// The agent cursor's arithmetic (desktop/browser/cursor-path.js): where a page point lands in the window, how long a glide takes, and the frames of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { BOX, GLIDE_MAX_MS, GLIDE_MIN_MS, boxAt, frames, glideMs, toWindow } = require('../browser/cursor-path');

const view = { x: 100, y: 50, width: 800, height: 600 };

test('a page point lands at zoom 1, 0.8 and 1.5 in window pixels', () => {
	assert.deepEqual(toWindow({ x: 10, y: 20 }, 1, view), { x: 110, y: 70, drawn: true });
	assert.deepEqual(toWindow({ x: 100, y: 100 }, 0.8, view), { x: 180, y: 130, drawn: true });
	assert.deepEqual(toWindow({ x: 100, y: 100 }, 1.5, view), { x: 250, y: 200, drawn: true });
});

test('a point off the viewport is not drawn, on all four edges', () => {
	for (const p of [{ x: -1, y: 10 }, { x: 10, y: -1 }, { x: 801, y: 10 }, { x: 10, y: 601 }]) assert.equal(toWindow(p, 1, view).drawn, false, JSON.stringify(p));
	assert.equal(toWindow({ x: 801, y: 10 }, 0.5, view).drawn, true, 'the viewport is wider in page pixels when the page is zoomed out');
	assert.equal(toWindow({ x: 401, y: 10 }, 2, view).drawn, false, 'and narrower when zoomed in');
});

test('points on the edge are drawn, clamped inside the view', () => {
	assert.deepEqual(toWindow({ x: 0, y: 0 }, 1, view), { x: 100, y: 50, drawn: true });
	assert.deepEqual(toWindow({ x: 800, y: 600 }, 1, view), { x: 899, y: 649, drawn: true });
});

test('numbers that are not numbers are never drawn', () => {
	for (const bad of [{ x: NaN, y: 1 }, { x: 1, y: Infinity }, { x: '5', y: 1 }, null, undefined]) assert.equal(toWindow(bad, 1, view).drawn, false);
	assert.equal(toWindow({ x: 1, y: 1 }, 0, view).drawn, false);
	assert.equal(toWindow({ x: 1, y: 1 }, 1, { x: 0, y: 0, width: 0, height: 10 }).drawn, false);
});

test('the glide is 90 ms at least, 180 ms at most, and 0 for no distance or reduced motion', () => {
	assert.equal(glideMs(0, false), 0);
	assert.equal(glideMs(0.5, false), 0);
	assert.equal(glideMs(1, false), GLIDE_MIN_MS);
	assert.equal(glideMs(400, false), Math.round(90 + 0.12 * 400));
	assert.equal(glideMs(5000, false), GLIDE_MAX_MS);
	assert.equal(GLIDE_MAX_MS, 180);
	assert.equal(glideMs(5000, true), 0);
	assert.equal(glideMs(NaN, false), 0);
});

test('frames start near the start, end exactly on the target, and ease out', () => {
	const f = frames({ x: 0, y: 0 }, { x: 100, y: 200 }, 160);

	assert.ok(f.length >= 5 && f.length <= 12);
	assert.deepEqual(f.at(-1), { x: 100, y: 200 });
	for (let i = 1; i < f.length; i++) assert.ok(f[i].x >= f[i - 1].x && f[i].y >= f[i - 1].y);
	const steps = f.map((p, i) => p.x - (f[i - 1]?.x ?? 0));

	assert.ok(steps[0] > steps.at(-1), 'big steps first, small last');
});

test('reduced motion (0 ms) is one frame: the target', () => {
	assert.deepEqual(frames({ x: 0, y: 0 }, { x: 5, y: 5 }, 0), [{ x: 5, y: 5 }]);
});

test('the box is centred on the point and kept inside the view; the arrow tip is where the point sits in the box', () => {
	assert.deepEqual(boxAt({ x: 500, y: 300 }, view), { bounds: { x: 472, y: 272, width: BOX, height: BOX }, tip: { x: 28, y: 28 } });
	const corner = boxAt({ x: 100, y: 50 }, view);

	assert.deepEqual(corner.bounds, { x: 100, y: 50, width: BOX, height: BOX });
	assert.deepEqual(corner.tip, { x: 0, y: 0 });
	const far = boxAt({ x: 899, y: 649 }, view);

	assert.equal(far.bounds.x + far.bounds.width, 900);
	assert.equal(far.bounds.y + far.bounds.height, 650);
	assert.deepEqual(far.tip, { x: 55, y: 55 });
	assert.equal(boxAt({ x: 5, y: 5 }, { x: 0, y: 0, width: 40, height: 40 }), null, 'a view smaller than the box shows no cursor');
});
