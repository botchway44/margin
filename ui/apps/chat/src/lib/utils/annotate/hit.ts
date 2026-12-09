/** Which mark is under a point (fractions of the picture). Used to select and move a mark with no tool on. */
import { type Mark, type Point } from '#lib/utils/annotate/model.ts';

function segmentDistance(p: Point, a: Point, b: Point, w: number, h: number): number {
	const ax = a.x * w;
	const ay = a.y * h;
	const dx = b.x * w - ax;
	const dy = b.y * h - ay;
	const len = dx * dx + dy * dy;
	const t =
		len === 0 ? 0 : Math.min(1, Math.max(0, ((p.x * w - ax) * dx + (p.y * h - ay) * dy) / len));

	return Math.hypot(p.x * w - (ax + t * dx), p.y * h - (ay + t * dy));
}

/** distance in picture pixels from `p` to the mark (0 inside a box) */
export function distanceTo(mark: Mark, p: Point, w: number, h: number): number {
	switch (mark.kind) {
		case 'box':
		case 'highlight': {
			const x1 = Math.min(mark.a.x, mark.b.x) * w;
			const x2 = Math.max(mark.a.x, mark.b.x) * w;
			const y1 = Math.min(mark.a.y, mark.b.y) * h;
			const y2 = Math.max(mark.a.y, mark.b.y) * h;
			const dx = Math.max(x1 - p.x * w, 0, p.x * w - x2);
			const dy = Math.max(y1 - p.y * h, 0, p.y * h - y2);

			return mark.kind === 'highlight' || dx > 0 || dy > 0
				? Math.hypot(dx, dy)
				: Math.min(p.x * w - x1, x2 - p.x * w, p.y * h - y1, y2 - p.y * h);
		}
		case 'arrow':
			return segmentDistance(p, mark.from, mark.to, w, h);
		case 'pen':
			return mark.points.length < 2
				? Infinity
				: Math.min(
						...mark.points.slice(1).map((q, i) => segmentDistance(p, mark.points[i], q, w, h))
					);
		case 'note':
		case 'text':
			return Math.hypot((p.x - mark.at.x) * w, (p.y - mark.at.y) * h);
	}
}

/** The nearest mark within `reach` picture pixels, last made wins a tie (it is drawn on top). */
export function markAt(marks: Mark[], p: Point, w: number, h: number, reach: number): Mark | null {
	let best: Mark | null = null;
	let bestDistance = reach;

	for (const mark of marks) {
		const d = distanceTo(mark, p, w, h);

		if (d <= bestDistance) {
			best = mark;
			bestDistance = d;
		}
	}

	return best;
}
