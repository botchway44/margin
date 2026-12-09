/**
 * The marks on a picture and the pure functions that change them (docs/plans/annotate.md 3.2). Geometry is stored as fractions 0..1 of the
 * picture, so a mark survives zoom, resize and a phone width. Nothing here touches the page.
 */
import {
	ANNOTATE_MAX_MARKS,
	ANNOTATE_MAX_NOTE,
	ANNOTATE_MAX_PEN_POINTS
} from '#lib/constants/annotate.constants.ts';

export const MAX_MARKS = ANNOTATE_MAX_MARKS;
export const MAX_NOTE = ANNOTATE_MAX_NOTE;

export interface Point {
	x: number;
	y: number;
}

export type MarkKind = 'arrow' | 'box' | 'highlight' | 'note' | 'pen' | 'text';

interface MarkBase {
	id: string;
	note: string;
	page: number;
	/** the text under the mark, set by a surface that can read it */
	covered?: string;
}

export interface BoxMark extends MarkBase {
	kind: 'box' | 'highlight';
	a: Point;
	b: Point;
}

export interface ArrowMark extends MarkBase {
	kind: 'arrow';
	from: Point;
	to: Point;
}

export interface PenMark extends MarkBase {
	kind: 'pen';
	points: Point[];
}

export interface NoteMark extends MarkBase {
	kind: 'note';
	at: Point;
}

export interface TextMark extends MarkBase {
	kind: 'text';
	at: Point;
}

export type Mark = ArrowMark | BoxMark | NoteMark | PenMark | TextMark;

export const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

export function addMark(marks: Mark[], mark: Mark): Mark[] {
	return marks.length >= MAX_MARKS ? marks : [...marks, mark];
}

export function deleteMark(marks: Mark[], id: string): Mark[] {
	return marks.some((m) => m.id === id) ? marks.filter((m) => m.id !== id) : marks;
}

export function setNote(marks: Mark[], id: string, note: string): Mark[] {
	return marks.map((m) => (m.id === id ? { ...m, note: note.slice(0, MAX_NOTE) } : m));
}

/** The shift that keeps a set of coordinates inside 0..1, so a shape that hits an edge keeps its size. */
function limit(values: number[], delta: number): number {
	return Math.min(Math.max(delta, -Math.min(...values)), 1 - Math.max(...values));
}

function shift(p: Point, dx: number, dy: number): Point {
	return { x: p.x + dx, y: p.y + dy };
}

/** One mark moved by a fraction of the picture, held inside it so a shape that hits an edge keeps its size. */
export function shiftMark(m: Mark, dx: number, dy: number): Mark {
	const pts = pointsOf(m);
	const mx = limit(
		pts.map((p) => p.x),
		dx
	);
	const my = limit(
		pts.map((p) => p.y),
		dy
	);

	switch (m.kind) {
		case 'box':
		case 'highlight':
			return { ...m, a: shift(m.a, mx, my), b: shift(m.b, mx, my) };
		case 'arrow':
			return { ...m, from: shift(m.from, mx, my), to: shift(m.to, mx, my) };
		case 'pen':
			return { ...m, points: m.points.map((p) => shift(p, mx, my)) };
		case 'note':
		case 'text':
			return { ...m, at: shift(m.at, mx, my) };
	}
}

export function moveMark(marks: Mark[], id: string, dx: number, dy: number): Mark[] {
	return marks.map((m) => (m.id === id ? shiftMark(m, dx, dy) : m));
}

/** Every point a mark is made of. */
export function pointsOf(m: Mark): Point[] {
	switch (m.kind) {
		case 'box':
		case 'highlight':
			return [m.a, m.b];
		case 'arrow':
			return [m.from, m.to];
		case 'pen':
			return m.points;
		case 'note':
		case 'text':
			return [m.at];
	}
}

/** Marks in the order they were made; a text mark carries no number (it is its own label). */
export function numbered(marks: Mark[]): { mark: Mark; n: number | null }[] {
	let n = 0;

	return marks.map((mark) => ({ mark, n: mark.kind === 'text' ? null : ++n }));
}

/** A stroke cut to at most `max` points by even sampling; both ends are kept. */
export function simplifyPen(points: Point[], max = ANNOTATE_MAX_PEN_POINTS): Point[] {
	if (points.length <= max) return points;

	const out: Point[] = [];
	const step = (points.length - 1) / (max - 1);

	for (let i = 0; i < max; i++) out.push(points[Math.round(i * step)]);

	return out;
}

/** Undo and redo: the marks now, and the lists either side. */
export interface History {
	past: Mark[][];
	marks: Mark[];
	future: Mark[][];
}

const HISTORY_DEPTH = 100;

export const newHistory = (): History => ({ future: [], marks: [], past: [] });

export function commit(h: History, marks: Mark[]): History {
	if (marks === h.marks) return h;

	return { future: [], marks, past: [...h.past, h.marks].slice(-HISTORY_DEPTH) };
}

export function undo(h: History): History {
	const prev = h.past[h.past.length - 1];

	return prev ? { future: [h.marks, ...h.future], marks: prev, past: h.past.slice(0, -1) } : h;
}

export function redo(h: History): History {
	const next = h.future[0];

	return next ? { future: h.future.slice(1), marks: next, past: [...h.past, h.marks] } : h;
}
