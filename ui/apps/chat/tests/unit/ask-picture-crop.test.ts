// Select and ask, S2: the pure geometry of Area and Draw. A box and a stroke are fractions 0..1 of the page picture, so zoom, resize and scroll never move them.
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import type { AskStroke } from '#lib/types/index.ts';
import { boxFromPoints, boxTooSmall, drawingBox, limitStrokes, moveCrosshair, pixelRect, strokesBox, strokesInBox } from '#lib/utils/picture/crop.ts';
import { describe, expect, it } from 'vitest';

describe('boxFromPoints: a drag, in pixels of what is shown, becomes fractions of the picture', () => {
	it('is the same whichever corner the drag starts from', () => {
		const a = boxFromPoints({ x: 50, y: 20 }, { x: 150, y: 120 }, 200, 400);
		const b = boxFromPoints({ x: 150, y: 120 }, { x: 50, y: 20 }, 200, 400);

		expect(a).toEqual({ h: 0.25, w: 0.5, x: 0.25, y: 0.05 });
		expect(b).toEqual(a);
	});

	it('stops at the edges of the picture, however far the pointer went', () => {
		expect(boxFromPoints({ x: -30, y: -10 }, { x: 999, y: 999 }, 200, 400)).toEqual({ h: 1, w: 1, x: 0, y: 0 });
	});

	it('a box under 8 pixels either way is a click, not an area', () => {
		expect(boxTooSmall(boxFromPoints({ x: 10, y: 10 }, { x: 14, y: 90 }, 200, 400), 200, 400)).toBe(true);
		expect(boxTooSmall(boxFromPoints({ x: 10, y: 10 }, { x: 90, y: 17 }, 200, 400), 200, 400)).toBe(true);
		expect(boxTooSmall(boxFromPoints({ x: 10, y: 10 }, { x: 18, y: 18 }, 200, 400), 200, 400)).toBe(false);
	});
});

describe('pixelRect: the cut is made at the picture\'s own resolution, not at the size shown', () => {
	it('turns fractions into whole pixels of the natural size', () => {
		expect(pixelRect({ h: 0.5, w: 0.25, x: 0.1, y: 0.2 }, 4000, 3000)).toEqual({ sh: 1500, sw: 1000, sx: 400, sy: 600 });
	});

	it('never goes outside the picture and is never empty', () => {
		const r = pixelRect({ h: 0.5, w: 0.5, x: 0.9, y: 0.9 }, 100, 100);

		expect(r.sx + r.sw).toBeLessThanOrEqual(100);
		expect(r.sy + r.sh).toBeLessThanOrEqual(100);
		expect(pixelRect({ h: 0, w: 0, x: 0.5, y: 0.5 }, 100, 100)).toMatchObject({ sh: 1, sw: 1 });
	});
});

const stroke = (n: number, from = 0): AskStroke => Array.from({ length: n }, (_, i) => ({ x: ((from + i) % 100) / 100, y: ((from + i) % 50) / 100 }));

describe('limitStrokes: caps on a drawing', () => {
	it('keeps at most 30 strokes (the first 30)', () => {
		const many = Array.from({ length: ASK_PICTURE.MAX_STROKES + 5 }, (_, i) => stroke(3, i));

		expect(limitStrokes(many)).toHaveLength(ASK_PICTURE.MAX_STROKES);
	});

	it('cuts a stroke to at most 200 points, evenly, and keeps its first and last point', () => {
		const long = stroke(5000);
		const [out] = limitStrokes([long]);

		expect(out.length).toBeLessThanOrEqual(ASK_PICTURE.MAX_POINTS);
		expect(out.length).toBeGreaterThan(100);
		expect(out[0]).toEqual(long[0]);
		expect(out[out.length - 1]).toEqual(long[long.length - 1]);
	});

	it('drops a stroke with no points, drops points that are not numbers, and keeps every point inside 0..1', () => {
		const out = limitStrokes([[], [{ x: Number.NaN, y: 0.5 }, { x: -2, y: 7 }, { x: 0.5, y: 0.5 }]]);

		expect(out).toEqual([[{ x: 0, y: 1 }, { x: 0.5, y: 0.5 }]]);
	});
});

describe('the box of a drawing: its strokes plus a margin of a quarter of the page\'s shorter side', () => {
	const one: AskStroke[] = [[{ x: 0.4, y: 0.4 }, { x: 0.5, y: 0.5 }]];

	it('strokesBox is the tight bounds', () => {
		expect(strokesBox(one)).toEqual({ h: expect.closeTo(0.1, 6), w: expect.closeTo(0.1, 6), x: 0.4, y: 0.4 });
		expect(strokesBox([])).toBeNull();
	});

	it('adds a quarter of the shorter side on every side (a 1000 x 500 page gives 125 px, so 0.125 across and 0.25 down)', () => {
		const box = drawingBox(one, 1000, 500);

		expect(box.x).toBeCloseTo(0.4 - 0.125, 6);
		expect(box.w).toBeCloseTo(0.1 + 0.25, 6);
		expect(box.y).toBeCloseTo(0.4 - 0.25, 6);
		expect(box.h).toBeCloseTo(0.1 + 0.5, 6);
	});

	it('is cut off at the edges of the page', () => {
		const box = drawingBox([[{ x: 0.01, y: 0.01 }, { x: 0.99, y: 0.99 }]], 1000, 1000);

		expect(box).toEqual({ h: 1, w: 1, x: 0, y: 0 });
	});

	it('strokesInBox puts the strokes in the box\'s own fractions (what is burned into the cut)', () => {
		const out = strokesInBox(one, { h: 0.5, w: 0.5, x: 0.3, y: 0.3 });

		expect(out[0][0].x).toBeCloseTo(0.2, 6);
		expect(out[0][1].y).toBeCloseTo(0.4, 6);
	});
});

describe('moveCrosshair: the keyboard way to make an area (arrows 10 px, Shift 50 px, kept inside the picture)', () => {
	it('moves by 10, or 50 with Shift', () => {
		expect(moveCrosshair({ x: 100, y: 100 }, 'ArrowRight', false, 300, 300)).toEqual({ x: 110, y: 100 });
		expect(moveCrosshair({ x: 100, y: 100 }, 'ArrowUp', true, 300, 300)).toEqual({ x: 100, y: 50 });
	});

	it('stops at the edges and ignores other keys', () => {
		expect(moveCrosshair({ x: 295, y: 5 }, 'ArrowRight', true, 300, 300)).toEqual({ x: 300, y: 5 });
		expect(moveCrosshair({ x: 295, y: 5 }, 'ArrowUp', false, 300, 300)).toEqual({ x: 295, y: 0 });
		expect(moveCrosshair({ x: 5, y: 5 }, 'a', false, 300, 300)).toBeNull();
	});
});
