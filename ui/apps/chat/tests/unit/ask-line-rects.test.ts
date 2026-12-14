import { bubbleTops, mergeLineRects } from '#lib/utils/ask/line-rects.ts';
import { describe, expect, it } from 'vitest';

const r = (left: number, top: number, right: number, bottom: number) => ({ bottom, left, right, top });

describe('mergeLineRects', () => {
	it('joins two rects on one line into one box', () => {
		const out = mergeLineRects([r(10, 20, 50, 36), r(50, 21, 90, 37)], { left: 0, top: 0 }, 0);

		expect(out).toEqual([{ h: 17, w: 80, x: 10, y: 20 }]);
	});

	it('gives a wrapped selection one box per visual line', () => {
		const out = mergeLineRects([r(10, 20, 200, 36), r(10, 40, 80, 56)], { left: 0, top: 0 }, 0);

		expect(out).toHaveLength(2);
		expect(out[0].y).toBe(20);
		expect(out[1].y).toBe(40);
	});

	it('drops empty and zero-width rects', () => {
		expect(mergeLineRects([r(10, 20, 10, 36), r(10, 20, 30, 20), r(5, 5, 4, 9)], { left: 0, top: 0 }, 0)).toEqual([]);
	});

	it('converts to the content frame and pads each box', () => {
		const out = mergeLineRects([r(110, 220, 150, 236)], { left: 100, top: 200 }, 2);

		expect(out).toEqual([{ h: 20, w: 44, x: 8, y: 18 }]);
	});

	it('is the same whatever order the rects come in', () => {
		const a = mergeLineRects([r(50, 20, 90, 36), r(10, 20, 50, 36), r(10, 40, 80, 56)], { left: 0, top: 0 }, 0);
		const b = mergeLineRects([r(10, 40, 80, 56), r(10, 20, 50, 36), r(50, 20, 90, 36)], { left: 0, top: 0 }, 0);

		expect(a).toEqual(b);
	});
});

describe('bubbleTops', () => {
	it('keeps each bubble where it wants to be when none touch', () => {
		expect(bubbleTops([0, 100, 200], 28, 2, 1000)).toEqual([0, 100, 200]);
	});

	it('stacks bubbles that would overlap downward, in the order given', () => {
		expect(bubbleTops([10, 12, 14], 28, 2, 1000)).toEqual([10, 40, 70]);
	});

	it('keeps the bubbles inside the frame', () => {
		expect(bubbleTops([990, 995], 28, 2, 1000)).toEqual([942, 972]);
	});

	it('answers in the order of the cards, not of the page', () => {
		expect(bubbleTops([100, 10], 28, 2, 1000)).toEqual([100, 10]);
	});
});
