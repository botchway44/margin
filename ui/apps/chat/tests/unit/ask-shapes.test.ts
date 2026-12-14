// The shapes of the Ask pill (docs/plans/ask-pill.md): line, arrow, rectangle, ellipse, step and text, as pure marks. Hit-testing, resizing, the number of the next
// step, the outline kept on the card, and what each shape is drawn from (the same description the screen and the burn-in use).
import { ASK_INK } from '#lib/constants/ask.constants.ts';
import { distanceTo, markAt } from '#lib/utils/annotate/hit.ts';
import { commit, type Mark, markBounds, newHistory, nextStep, redo, resizeMark, undo } from '#lib/utils/annotate/model.ts';
import { outlineStrokes } from '#lib/utils/ask/ink-outline.ts';
import { primitives } from '#lib/utils/picture/geometry.ts';
import { describe, expect, it } from 'vitest';

const W = 400;
const H = 200;
const base = { note: '', page: 1 };
const line: Mark = { ...base, from: { x: 0.1, y: 0.5 }, id: 'l', kind: 'line', to: { x: 0.9, y: 0.5 } };
const arrow: Mark = { ...base, from: { x: 0.1, y: 0.2 }, id: 'a', kind: 'arrow', to: { x: 0.5, y: 0.2 } };
const rect: Mark = { ...base, a: { x: 0.2, y: 0.2 }, b: { x: 0.6, y: 0.8 }, id: 'r', kind: 'box' };
const ellipse: Mark = { ...base, a: { x: 0.2, y: 0.2 }, b: { x: 0.6, y: 0.8 }, id: 'e', kind: 'ellipse' };
const step = (id: string, n: number, x = 0.5, y = 0.5): Mark => ({ ...base, at: { x, y }, id, kind: 'step', n });
const label: Mark = { ...base, at: { x: 0.3, y: 0.3 }, id: 't', kind: 'text', note: 'here' };

/** the two corners of a box-like mark */
function twoPoints(m: Mark): [{ x: number; y: number }, { x: number; y: number }] {
	if (!('a' in m)) throw new Error('not a box');

	return [m.a, m.b];
}

describe('hit-testing the new shapes', () => {
	it('a line is hit along itself and not far from it', () => {
		expect(distanceTo(line, { x: 0.5, y: 0.5 }, W, H)).toBeCloseTo(0, 5);
		expect(distanceTo(line, { x: 0.5, y: 0.5 + 10 / H }, W, H)).toBeCloseTo(10, 4);
		expect(markAt([line], { x: 0.5, y: 0.9 }, W, H, 12)).toBeNull();
		expect(markAt([line], { x: 0.5, y: 0.5 + 5 / H }, W, H, 12)?.id).toBe('l');
	});

	it('an arrow is hit along its shaft', () => {
		expect(markAt([arrow], { x: 0.3, y: 0.2 }, W, H, 8)?.id).toBe('a');
	});

	it('an ellipse is hit on its outline, not at its centre and not at the corner of its box', () => {
		// the centre is 0.4, 0.5 (160 x 100 px); the right end of the outline is at x = 0.6
		expect(distanceTo(ellipse, { x: 0.6, y: 0.5 }, W, H)).toBeCloseTo(0, 3);
		expect(distanceTo(ellipse, { x: 0.4, y: 0.5 }, W, H)).toBeGreaterThan(50);
		expect(markAt([ellipse], { x: 0.2, y: 0.2 }, W, H, 8)).toBeNull();
		expect(markAt([ellipse], { x: 0.6, y: 0.5 }, W, H, 8)?.id).toBe('e');
	});

	it('a step and a label are hit near their point', () => {
		expect(markAt([step('s', 1)], { x: 0.5 + 4 / W, y: 0.5 }, W, H, 12)?.id).toBe('s');
		expect(markAt([label], { x: 0.3, y: 0.3 }, W, H, 12)?.id).toBe('t');
	});
});

describe('steps are numbered 1, 2, 3 by what is on the picture', () => {
	it('the next step is one past the highest, and starts at 1', () => {
		expect(nextStep([])).toBe(1);
		expect(nextStep([rect, step('a', 1), step('b', 2)])).toBe(3);
	});

	it('taking a step back (undo) gives its number back', () => {
		let h = commit(newHistory(), [step('a', 1)]);

		h = commit(h, [...h.marks, step('b', 2)]);
		expect(nextStep(h.marks)).toBe(3);
		h = undo(h);
		expect(nextStep(h.marks)).toBe(2);
		h = redo(h);
		expect(nextStep(h.marks)).toBe(3);
	});
});

describe('bounds and resizing', () => {
	it('bounds of each shape are the box round its points', () => {
		const b = markBounds(rect);

		expect([b.x, b.y, b.w, b.h].map((n) => Math.round(n * 1000) / 1000)).toEqual([0.2, 0.2, 0.4, 0.6]);
		expect(markBounds(line).y).toBe(0.5);
	});

	it('resizing maps the shape into the new box, a rectangle and a line alike', () => {
		const to = { h: 0.3, w: 0.2, x: 0.5, y: 0.1 };
		const r = twoPoints(resizeMark(rect, markBounds(rect), to));

		expect(r[0].x).toBeCloseTo(0.5);
		expect(r[1].x).toBeCloseTo(0.7);
		expect(r[0].y).toBeCloseTo(0.1);
		expect(r[1].y).toBeCloseTo(0.4);

		const l = resizeMark(line, markBounds(line), { h: 0.2, w: 0.4, x: 0.1, y: 0.1 });

		expect('to' in l && l.to.x).toBeCloseTo(0.5);
	});

	it('a box dragged inside out still keeps its corners ordered by the bounds', () => {
		const r = resizeMark(rect, markBounds(rect), { h: 0.2, w: 0.2, x: 0.7, y: 0.7 });

		expect(markBounds(r).x).toBeCloseTo(0.7);
	});
});

describe('what each shape is drawn from', () => {
	it('an ellipse is one ellipse primitive in the ink colour, centred in its box', () => {
		const [p] = primitives({ ...ellipse, colour: ASK_INK.palette[1] }, null, W, H);

		expect(p).toMatchObject({ colour: ASK_INK.palette[1], cx: 160, cy: 100, rx: 80, ry: 60, t: 'ellipse' });
	});

	it('a rectangle is outlined in the ink colour and is not filled', () => {
		const [p] = primitives({ ...rect, colour: ASK_INK.palette[2] }, null, W, H);

		expect(p).toMatchObject({ colour: ASK_INK.palette[2], fill: null, t: 'rect' });
	});

	it('a line is one stroke and an arrow is the stroke and a head', () => {
		expect(primitives(line, null, W, H)).toHaveLength(1);
		expect(primitives(arrow, null, W, H)).toHaveLength(2);
	});

	it('a step is a numbered badge and a text label is its words', () => {
		expect(primitives(step('s', 3), 3, W, H)[0]).toMatchObject({ n: 3, t: 'badge' });
		expect(primitives(label, null, W, H)[0]).toMatchObject({ t: 'label', text: 'here' });
	});

	it('the width choice (thin, medium, thick) widens the stroke', () => {
		const w = (thick: 1 | 2 | 3) => (primitives({ ...line, thick }, null, W, H)[0] as { width: number }).width;

		expect(w(1)).toBeLessThan(w(2));
		expect(w(2)).toBeLessThan(w(3));
	});
});

describe('the outline kept on the card (so the page can show where it was)', () => {
	it('every shape gives strokes inside the picture, and a step or a label a short one at its place', () => {
		const strokes = outlineStrokes([line, arrow, rect, ellipse, step('s', 1), label], 800, 400);

		expect(strokes.length).toBeGreaterThanOrEqual(6);
		for (const p of strokes.flat()) {
			expect(p.x).toBeGreaterThanOrEqual(0);
			expect(p.x).toBeLessThanOrEqual(1);
			expect(p.y).toBeGreaterThanOrEqual(0);
			expect(p.y).toBeLessThanOrEqual(1);
		}
	});

	it('an ellipse outline is sampled all round', () => {
		const [s] = outlineStrokes([ellipse], 800, 400);

		expect(s.length).toBeGreaterThan(16);
		expect(Math.min(...s.map((p) => p.x))).toBeCloseTo(0.2, 2);
		expect(Math.max(...s.map((p) => p.y))).toBeCloseTo(0.8, 2);
	});
});

describe('the cut holds the limits itself (not only the screen that made the marks)', () => {
	it('at most 30 marks, and none with a point that is not a number', async () => {
		const { limitMarks } = await import('#lib/utils/picture/crop.ts');
		const many = Array.from({ length: 45 }, (_, i) => step(`s${i}`, i + 1));
		const bad: Mark = { ...base, at: { x: Number.NaN, y: 0.5 }, id: 'bad', kind: 'step', n: 1 };
		const far: Mark = { ...base, a: { x: 0.1, y: 0.1 }, b: { x: Number.POSITIVE_INFINITY, y: 0.5 }, id: 'far', kind: 'box' };

		expect(limitMarks(many)).toHaveLength(30);
		expect(limitMarks([bad, far, rect]).map((m) => m.id)).toEqual(['r']);
	});
});
