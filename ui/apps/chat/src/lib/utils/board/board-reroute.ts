import { centeredIn } from './board-make.ts';
import { centerOf, edgePoint, type Working } from './board-state.ts';
import { isObject, type JsonObject, num, str } from './json.ts';

/** Put an arrow's two ends where its bound shapes are now. A shape that is gone or unbound leaves that end where it was. */
export function reroute(work: Working, arrow: JsonObject): void {
	const startId = isObject(arrow.startBinding) ? str(arrow.startBinding.elementId) : '';
	const endId = isObject(arrow.endBinding) ? str(arrow.endBinding.elementId) : '';
	const from = work.live(startId);
	const to = work.live(endId);

	if (!from && !to) return;

	const sx = num(arrow.x);
	const sy = num(arrow.y);
	const ex = sx + lastPoint(arrow).x;
	const ey = sy + lastPoint(arrow).y;
	const start = from
		? edgePoint(from, to ? centerOf(to).x : ex, to ? centerOf(to).y : ey)
		: { x: sx, y: sy };
	const end = to
		? edgePoint(to, from ? centerOf(from).x : sx, from ? centerOf(from).y : sy)
		: { x: ex, y: ey };
	const moved = work.patch(str(arrow.id), {
		height: Math.abs(end.y - start.y),
		points: [
			[0, 0],
			[end.x - start.x, end.y - start.y]
		],
		width: Math.abs(end.x - start.x),
		x: start.x,
		y: start.y
	});
	const label = work.label(str(arrow.id));

	if (moved && label) work.patch(str(label.id), centeredIn(moved, str(label.text)));
}

function lastPoint(arrow: JsonObject): { x: number; y: number } {
	const points = Array.isArray(arrow.points) ? arrow.points : [];
	const last = points[points.length - 1];

	return Array.isArray(last)
		? { x: num(last[0]), y: num(last[1]) }
		: { x: num(arrow.width), y: num(arrow.height) };
}
