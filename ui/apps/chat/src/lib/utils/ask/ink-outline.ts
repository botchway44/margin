/**
 * What a card keeps of the shapes drawn for it (docs/plans/ask-pill.md): one outline stroke per mark, in fractions of the whole picture, so the page can show where the
 * drawing was (AskMarks) and the card's box can be worked out (drawingBox). The picture sent is NOT made from these: the marks themselves are burned in
 * (utils/picture/cut.ts), with the true shapes, colours and numbers. A step and a label have no line to follow, so they give a small ring or box at their place.
 */
import type { Mark } from '#lib/utils/annotate/model.ts';
import { clamp01 } from '#lib/utils/annotate/model.ts';
import type { AskPoint, AskStroke } from '#lib/types/index.ts';
import { unit } from '#lib/utils/picture/geometry.ts';

const ELLIPSE_POINTS = 32;
const RING_POINTS = 14;

let ruler: CanvasRenderingContext2D | null | undefined;

/** The width of a label in pixels at `size`, measured (CJK and emoji are wider than a letter); an estimate where no canvas exists. */
export function textWidth(text: string, size: number): number {
	if (ruler === undefined) ruler = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');

	if (!ruler) return text.length * size * 0.6;

	ruler.font = `600 ${size}px sans-serif`;

	return ruler.measureText(text).width;
}

const fit = (p: AskPoint): AskPoint => ({ x: clamp01(p.x), y: clamp01(p.y) });

/** a ring of `r` pixels round a point, as fractions */
function ring(at: AskPoint, r: number, w: number, h: number): AskStroke {
	return Array.from({ length: RING_POINTS + 1 }, (_, i) => {
		const a = (i / RING_POINTS) * Math.PI * 2;

		return fit({ x: at.x + (Math.cos(a) * r) / w, y: at.y + (Math.sin(a) * r) / h });
	});
}

/** The outline of one mark; `w` and `h` are the picture's size in pixels (a label's length and a ring's size are in pixels). */
export function outlineOf(mark: Mark, w: number, h: number): AskStroke {
	const u = unit(w, h);

	switch (mark.kind) {
		case 'line':
			return [fit(mark.from), fit(mark.to)];
		case 'arrow': {
			const dx = (mark.to.x - mark.from.x) * w;
			const dy = (mark.to.y - mark.from.y) * h;
			const angle = Math.atan2(dy, dx);
			const head = u * 6;
			const wing = (a: number): AskPoint => ({ x: mark.to.x - (head * Math.cos(angle + a)) / w, y: mark.to.y - (head * Math.sin(angle + a)) / h });

			return [mark.from, mark.to, wing(0.5), mark.to, wing(-0.5)].map(fit);
		}
		case 'box':
		case 'highlight': {
			const { a, b } = mark;

			return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a].map(fit);
		}
		case 'ellipse': {
			const cx = (mark.a.x + mark.b.x) / 2;
			const cy = (mark.a.y + mark.b.y) / 2;
			const rx = Math.abs(mark.b.x - mark.a.x) / 2;
			const ry = Math.abs(mark.b.y - mark.a.y) / 2;

			return Array.from({ length: ELLIPSE_POINTS + 1 }, (_, i) => {
				const t = (i / ELLIPSE_POINTS) * Math.PI * 2;

				return fit({ x: cx + Math.cos(t) * rx, y: cy + Math.sin(t) * ry });
			});
		}
		case 'pen':
			return mark.points.map(fit);
		case 'note':
		case 'step':
			return ring(mark.at, u * 6, w, h);
		case 'text': {
			const size = u * 7;
			const width = Math.max(size, textWidth(mark.note, size));
			const { at } = mark;
			const right = { x: at.x + width / w, y: at.y };
			const down = (p: AskPoint): AskPoint => ({ x: p.x, y: p.y + (size * 1.2) / h });

			return [at, right, down(right), down(at), at].map(fit);
		}
	}
}

/** One outline stroke per mark, in the order the marks were made. */
export function outlineStrokes(marks: readonly Mark[], w: number, h: number): AskStroke[] {
	return marks.map((m) => outlineOf(m, w, h)).filter((s) => s.length > 0);
}
