/**
 * ONE drawing description for a mark, used by the on-screen SVG (MarkShape.svelte) and by the flatten that burns the marks into the picture,
 * so what the person sees is what is sent (docs/plans/annotate.md 3.5). Everything is in picture pixels of the size asked for.
 */
import { type Mark, type Point } from '#lib/utils/annotate/model.ts';

export type Primitive =
	| { t: 'badge'; x: number; y: number; r: number; n: number }
	| { t: 'label'; x: number; y: number; size: number; text: string }
	| { t: 'poly'; points: [number, number][]; width: number; closed?: boolean; fill?: boolean }
	| {
			t: 'rect';
			x: number;
			y: number;
			w: number;
			h: number;
			width: number;
			fill: 'accent-soft' | null;
	  };

/** Line width and badge size grow with the picture so they read at any size. */
export function unit(width: number, height: number): number {
	return Math.max(2, Math.round(Math.max(width, height) / 320));
}

const px = (p: Point, w: number, h: number): [number, number] => [p.x * w, p.y * h];

/** The pieces one mark is drawn from. `n` is its badge number; null for a text mark. */
export function primitives(mark: Mark, n: number | null, w: number, h: number): Primitive[] {
	const u = unit(w, h);

	switch (mark.kind) {
		case 'box':
		case 'highlight': {
			const [x1, y1] = px(mark.a, w, h);
			const [x2, y2] = px(mark.b, w, h);
			const out: Primitive[] = [
				{
					fill: mark.kind === 'highlight' ? 'accent-soft' : null,
					h: Math.abs(y2 - y1),
					t: 'rect',
					w: Math.abs(x2 - x1),
					width: mark.kind === 'highlight' ? 0 : u,
					x: Math.min(x1, x2),
					y: Math.min(y1, y2)
				}
			];

			if (n !== null)
				out.push({ n, r: u * 5, t: 'badge', x: Math.min(x1, x2), y: Math.min(y1, y2) });

			return out;
		}
		case 'arrow': {
			const [x1, y1] = px(mark.from, w, h);
			const [x2, y2] = px(mark.to, w, h);
			const angle = Math.atan2(y2 - y1, x2 - x1);
			const head = u * 6;
			const wing = (a: number): [number, number] => [
				x2 - head * Math.cos(angle + a),
				y2 - head * Math.sin(angle + a)
			];
			const out: Primitive[] = [
				{
					points: [
						[x1, y1],
						[x2, y2]
					],
					t: 'poly',
					width: u
				},
				{ points: [wing(0.5), [x2, y2], wing(-0.5)], t: 'poly', width: u }
			];

			if (n !== null) out.push({ n, r: u * 5, t: 'badge', x: x1, y: y1 });

			return out;
		}
		case 'pen': {
			const points = mark.points.map((p) => px(p, w, h));
			const out: Primitive[] = [{ points, t: 'poly', width: u }];

			if (n !== null && points[0])
				out.push({ n, r: u * 5, t: 'badge', x: points[0][0], y: points[0][1] });

			return out;
		}
		case 'note': {
			const [x, y] = px(mark.at, w, h);

			return n === null ? [] : [{ n, r: u * 6, t: 'badge', x, y }];
		}
		case 'text': {
			const [x, y] = px(mark.at, w, h);

			return mark.note ? [{ size: u * 7, t: 'label', text: mark.note, x, y }] : [];
		}
	}
}
