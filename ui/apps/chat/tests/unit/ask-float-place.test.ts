// Floating ask (S9a): where the pill and the comment popover go. Pure placement math.
import { place } from '#lib/utils/ask/float-place.ts';
import { describe, expect, it } from 'vitest';

const frame = { bottom: 800, left: 100, right: 500, top: 0 };
const size = { h: 40, w: 200 };
const at = (left: number, top: number, w = 80, h = 20) => ({ bottom: top + h, left, right: left + w, top });

describe('place', () => {
	it('goes 8 px below the anchor, level with its left edge', () => {
		expect(place({ anchor: at(150, 100), frame, size })).toMatchObject({ hidden: false, side: 'below', x: 150, y: 128 });
	});

	it('uses a given x (the pill hangs 24 px left of the end of the selection)', () => {
		expect(place({ anchor: at(150, 100), frame, size, x: 206 }).x).toBe(206);
	});

	it('flips above when there is no room below, and sits 8 px over the anchor', () => {
		const p = place({ anchor: at(150, 760), frame, size });

		expect(p).toMatchObject({ side: 'above', y: 760 - 8 - 40 });
	});

	it('prefers above when asked and it fits', () => {
		expect(place({ anchor: at(150, 300), frame, prefer: 'above', size }).side).toBe('above');
	});

	it('clamps inside the frame on the left, the right, and when wider than the frame', () => {
		expect(place({ anchor: at(100, 100), frame, size, x: 90 }).x).toBe(108);
		expect(place({ anchor: at(480, 100), frame, size }).x).toBe(500 - 8 - 200);
		expect(place({ anchor: at(150, 100), frame: { ...frame, right: 250 }, size }).x).toBe(108);
	});

	it('clamps vertically when neither side has room', () => {
		const p = place({ anchor: at(150, 10, 80, 780), frame: { ...frame, bottom: 800 }, size });

		expect(p.y).toBeGreaterThanOrEqual(8);
		expect(p.y + 40).toBeLessThanOrEqual(792);
	});

	it('is hidden when the anchor is out of the frame (scrolled away)', () => {
		expect(place({ anchor: at(150, -60), frame, size }).hidden).toBe(true);
		expect(place({ anchor: at(150, 900), frame, size }).hidden).toBe(true);
	});

	it('follows a scroll: the same words 50 px higher give a place 50 px higher', () => {
		expect(place({ anchor: at(150, 150), frame, size }).y - place({ anchor: at(150, 100), frame, size }).y).toBe(50);
	});

	it('works at zoom 0.8 and 1.5 (sizes and rects arrive already scaled)', () => {
		for (const z of [0.8, 1.5]) {
			const p = place({ anchor: at(150 * z, 100 * z, 80 * z, 20 * z), frame, gap: 8 * z, size: { h: 40 * z, w: 200 * z } });

			expect(p.y).toBeCloseTo(120 * z + 8 * z, 5);
		}
	});
});
