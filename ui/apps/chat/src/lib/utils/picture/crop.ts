/**
 * The pure geometry of Area and Draw (docs/plans/select-and-ask.md 3.6). A box and a stroke are fractions 0..1 of the page picture, so zoom, resize and scroll
 * never move them. The cut is made from the picture's own pixels (`pixelRect`), never from what is shown.
 */
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import type { AskBox, AskPoint, AskStroke } from '#lib/types/index.ts';
import { mapMark, type Mark, pointsOf } from '#lib/utils/annotate/model.ts';

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** A drag from `a` to `b`, in pixels of what is shown (`width` x `height`), as fractions of the picture, whichever corner it started from, inside the picture. */
export function boxFromPoints(a: AskPoint, b: AskPoint, width: number, height: number): AskBox {
	const x1 = clamp01(Math.min(a.x, b.x) / width);
	const x2 = clamp01(Math.max(a.x, b.x) / width);
	const y1 = clamp01(Math.min(a.y, b.y) / height);
	const y2 = clamp01(Math.max(a.y, b.y) / height);

	return { h: y2 - y1, w: x2 - x1, x: x1, y: y1 };
}

export interface SmallBoxLimits {
	/** the smallest side in pixels as shown (default 8) */
	minPx?: number;
	/** the smallest side as a fraction of the picture (default 0; a PDF page uses 0.01) */
	minFraction?: number;
}

/** A box under 8 pixels either way, as shown (or under the limits given), is a click and not an area. */
export function boxTooSmall(box: AskBox, width: number, height: number, limits: SmallBoxLimits = {}): boolean {
	const minPx = limits.minPx ?? ASK_PICTURE.MIN_BOX_PX;
	const minFraction = limits.minFraction ?? 0;

	// a little slack: 8 pixels of 200 is 0.04 and 0.04 x 200 is not exactly 8
	return box.w * width < minPx - 1e-6 || box.h * height < minPx - 1e-6 || box.w < minFraction - 1e-9 || box.h < minFraction - 1e-9;
}

/** The box in whole pixels of the picture's own size: never outside it, never empty. */
export function pixelRect(box: AskBox, naturalWidth: number, naturalHeight: number): { sx: number; sy: number; sw: number; sh: number } {
	const sx = Math.min(naturalWidth - 1, Math.max(0, Math.round(box.x * naturalWidth)));
	const sy = Math.min(naturalHeight - 1, Math.max(0, Math.round(box.y * naturalHeight)));
	const sw = Math.max(1, Math.min(naturalWidth - sx, Math.round(box.w * naturalWidth)));
	const sh = Math.max(1, Math.min(naturalHeight - sy, Math.round(box.h * naturalHeight)));

	return { sh, sw, sx, sy };
}

/** At most `max` points, evenly spread, first and last kept. */
function thin(points: AskStroke, max: number): AskStroke {
	if (points.length <= max) return points;

	return Array.from({ length: max }, (_, i) => points[Math.round((i * (points.length - 1)) / (max - 1))]);
}

/** A drawing's strokes as they are kept: at most 30, each at most 200 points, no point that is not a number, every point inside 0..1. */
export function limitStrokes(strokes: readonly AskStroke[], limits: { maxStrokes?: number; maxPoints?: number } = {}): AskStroke[] {
	return strokes
		.map((s) => s.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) })))
		.filter((s) => s.length > 0)
		.slice(0, limits.maxStrokes ?? ASK_PICTURE.MAX_STROKES)
		.map((s) => thin(s, limits.maxPoints ?? ASK_PICTURE.MAX_POINTS));
}

/** The tight bounds of some strokes; null when there are none. */
export function strokesBox(strokes: readonly AskStroke[]): AskBox | null {
	const points = strokes.flat();

	if (points.length === 0) return null;

	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);
	const x = Math.min(...xs);
	const y = Math.min(...ys);

	return { h: Math.max(...ys) - y, w: Math.max(...xs) - x, x, y };
}

/** What a drawing is cut from: its strokes plus a quarter of the page's shorter side on every side (so the model sees what was drawn on), inside the page. */
export function drawingBox(strokes: readonly AskStroke[], naturalWidth: number, naturalHeight: number): AskBox {
	const tight = strokesBox(strokes) ?? { h: 0, w: 0, x: 0, y: 0 };
	const margin = ASK_PICTURE.DRAW_MARGIN * Math.min(naturalWidth, naturalHeight);
	const mx = margin / naturalWidth;
	const my = margin / naturalHeight;
	const x1 = clamp01(tight.x - mx);
	const y1 = clamp01(tight.y - my);
	const x2 = clamp01(tight.x + tight.w + mx);
	const y2 = clamp01(tight.y + tight.h + my);

	return { h: y2 - y1, w: x2 - x1, x: x1, y: y1 };
}

/** Strokes of the page in the box's own fractions: what is burned into the cut. */
export function strokesInBox(strokes: readonly AskStroke[], box: AskBox): AskStroke[] {
	return strokes.map((s) => s.map((p) => ({ x: (p.x - box.x) / box.w, y: (p.y - box.y) / box.h })));
}

/** At most 30 marks, none with a point that is not a number: the limit does not depend on the screen that made them. */
export function limitMarks(marks: readonly Mark[], max: number = ASK_PICTURE.MAX_STROKES): Mark[] {
	return marks.filter((m) => pointsOf(m).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).slice(0, max);
}

/** The Ask pill's shapes in the box's own fractions: what is burned into the cut (with a shape's colour, width and number kept). */
export function marksInBox(marks: readonly Mark[], box: AskBox): Mark[] {
	return limitMarks(marks).map((m) => mapMark(m, (p) => ({ x: (p.x - box.x) / box.w, y: (p.y - box.y) / box.h })));
}

/** The keyboard way to make an area: an arrow moves the crosshair 10 px (50 with Shift), kept inside the picture as shown; any other key gives null. */
export function moveCrosshair(at: AskPoint, key: string, shift: boolean, width: number, height: number): AskPoint | null {
	const step = shift ? ASK_PICTURE.STEP_SHIFT_PX : ASK_PICTURE.STEP_PX;
	const moves: Record<string, [number, number] | undefined> = { ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step] };
	const d = moves[key];

	if (!d) return null;

	return { x: Math.min(width, Math.max(0, at.x + d[0])), y: Math.min(height, Math.max(0, at.y + d[1])) };
}
