import {
	addMark,
	commit,
	deleteMark,
	type Mark,
	MAX_MARKS,
	MAX_NOTE,
	moveMark,
	newHistory,
	numbered,
	redo,
	setNote,
	simplifyPen,
	undo
} from '#lib/utils/annotate/model.ts';
import { describe, expect, it } from 'vitest';

const note = (id: string, x = 0.5, y = 0.5): Mark => ({
	at: { x, y },
	id,
	kind: 'note',
	note: '',
	page: 1
});
const text = (id: string): Mark => ({
	at: { x: 0.1, y: 0.1 },
	id,
	kind: 'text',
	note: 'hello',
	page: 1
});
const box = (id: string): Mark => ({
	a: { x: 0.2, y: 0.2 },
	b: { x: 0.4, y: 0.4 },
	id,
	kind: 'box',
	note: '',
	page: 1
});

describe('mark-up model: add, number, delete', () => {
	it('numbers marks 1, 2, 3 in the order they were made; a text mark has no number', () => {
		let marks: Mark[] = [];

		marks = addMark(marks, note('a'));
		marks = addMark(marks, text('t'));
		marks = addMark(marks, box('b'));

		expect(numbered(marks).map((m) => [m.mark.id, m.n])).toEqual([
			['a', 1],
			['t', null],
			['b', 2]
		]);
	});

	it('renumbers after a delete', () => {
		const marks = [note('a'), note('b'), note('c')];
		const after = deleteMark(marks, 'a');

		expect(numbered(after).map((m) => [m.mark.id, m.n])).toEqual([
			['b', 1],
			['c', 2]
		]);
	});

	it('stops at the cap of 30 marks and keeps the first 30', () => {
		let marks: Mark[] = [];

		for (let i = 0; i < MAX_MARKS + 5; i++) marks = addMark(marks, note(`m${i}`));

		expect(marks).toHaveLength(MAX_MARKS);
		expect(marks[MAX_MARKS - 1].id).toBe(`m${MAX_MARKS - 1}`);
	});

	it('deleting an unknown id changes nothing', () => {
		const marks = [note('a')];

		expect(deleteMark(marks, 'zzz')).toEqual(marks);
	});
});

describe('mark-up model: move and note', () => {
	it('moves a mark by a fraction and keeps every point inside the picture (0..1)', () => {
		const moved = moveMark([box('b')], 'b', 0.9, -0.9)[0];

		if (moved.kind !== 'box') throw new Error('kind');

		expect(moved.a.x).toBeLessThanOrEqual(1);
		expect(moved.b.x).toBeLessThanOrEqual(1);
		expect(moved.a.y).toBeGreaterThanOrEqual(0);
		expect(moved.b.y).toBeGreaterThanOrEqual(0);
		// the box keeps its size when it hits the edge
		expect(moved.b.x - moved.a.x).toBeCloseTo(0.2, 5);
		expect(moved.b.y - moved.a.y).toBeCloseTo(0.2, 5);
	});

	it('moves a note mark', () => {
		const moved = moveMark([note('a', 0.5, 0.5)], 'a', 0.1, 0.2)[0];

		if (moved.kind !== 'note') throw new Error('kind');

		expect(moved.at.x).toBeCloseTo(0.6, 5);
		expect(moved.at.y).toBeCloseTo(0.7, 5);
	});

	it('cuts a note to 500 characters', () => {
		const out = setNote([note('a')], 'a', 'x'.repeat(MAX_NOTE + 50))[0];

		expect(out.note).toHaveLength(MAX_NOTE);
	});
});

describe('mark-up model: undo and redo', () => {
	it('undoes and redoes each change, and a new change clears redo', () => {
		let h = newHistory();

		h = commit(h, addMark(h.marks, note('a')));
		h = commit(h, addMark(h.marks, note('b')));
		expect(h.marks).toHaveLength(2);

		h = undo(h);
		expect(h.marks.map((m) => m.id)).toEqual(['a']);
		h = undo(h);
		expect(h.marks).toHaveLength(0);
		h = undo(h); // nothing left: stays
		expect(h.marks).toHaveLength(0);

		h = redo(h);
		expect(h.marks.map((m) => m.id)).toEqual(['a']);

		h = commit(h, addMark(h.marks, note('c')));
		expect(h.future).toHaveLength(0);
		expect(redo(h).marks.map((m) => m.id)).toEqual(['a', 'c']);
	});
});

describe('mark-up model: pen', () => {
	it('simplifies a long stroke to at most 200 points and keeps the ends', () => {
		const points = Array.from({ length: 1000 }, (_, i) => ({
			x: i / 999,
			y: Math.sin(i / 50) / 4 + 0.5
		}));
		const out = simplifyPen(points, 200);

		expect(out.length).toBeLessThanOrEqual(200);
		expect(out[0]).toEqual(points[0]);
		expect(out[out.length - 1]).toEqual(points[points.length - 1]);
	});

	it('leaves a short stroke alone', () => {
		const points = [
			{ x: 0, y: 0 },
			{ x: 0.5, y: 0.5 },
			{ x: 1, y: 1 }
		];

		expect(simplifyPen(points, 200)).toEqual(points);
	});
});
