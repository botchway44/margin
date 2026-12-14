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
		case 'ellipse': {
			// the outline: how far the point is from the ellipse, by the ray from its centre (close enough for a handful of pixels either way)
			const cx = ((mark.a.x + mark.b.x) / 2) * w;
			const cy = ((mark.a.y + mark.b.y) / 2) * h;
			const rx = Math.max(0.5, (Math.abs(mark.b.x - mark.a.x) / 2) * w);
			const ry = Math.max(0.5, (Math.abs(mark.b.y - mark.a.y) / 2) * h);
			const dx = p.x * w - cx;
			const dy = p.y * h - cy;
			const d = Math.hypot(dx, dy);

			if (d === 0) return Math.min(rx, ry);

			const k = Math.hypot(dx / rx, dy / ry);

			return Math.abs(d - d / k);
		}
		case 'arrow':
		case 'line':
			return segmentDistance(p, mark.from, mark.to, w, h);
		case 'pen':
			return mark.points.length < 2
				? Infinity
				: Math.min(
						...mark.points.slice(1).map((q, i) => segmentDistance(p, mark.points[i], q, w, h))
					);
		case 'note':
		case 'step':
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
