/**
 * Where the number of each marker sits on a picture. A number belongs at the top left of what it marks (an area's box, a drawing's strokes), but two things
 * asked about close together would pile their numbers on one another and the one underneath could not be pressed. So a number that lands within one badge of
 * an EARLIER one is moved right (then down) by one badge, until it is clear (a few tries). Pure: pixels in, pixels out, so it is tested alone.
 */
import type { AskPoint } from '#lib/types/index.ts';

/** a number's size in pixels, and the gap kept between two */
export const BADGE_PX = 28;
const GAP = 2;
const TRIES = 12;
const clash = (a: AskPoint, b: AskPoint) => Math.abs(a.x - b.x) < BADGE_PX + GAP && Math.abs(a.y - b.y) < BADGE_PX + GAP;

/** `wanted` are the top left corners in order of the cards; the result is where each number goes (the first never moves). */
export function badgeSpots(wanted: readonly AskPoint[], width: number, height: number): AskPoint[] {
	const placed: AskPoint[] = [];

	for (const want of wanted) {
		let spot = { x: want.x, y: want.y };

		for (let i = 0; i < TRIES && placed.some((p) => clash(p, spot)); i++) {
			// along the row first; at the edge, down a row and back to the start of it
			spot = spot.x + BADGE_PX + GAP + BADGE_PX > width ? { x: want.x, y: spot.y + BADGE_PX + GAP } : { x: spot.x + BADGE_PX + GAP, y: spot.y };
		}

		placed.push({ x: Math.min(Math.max(0, spot.x), Math.max(0, width - BADGE_PX)), y: Math.min(Math.max(0, spot.y), Math.max(0, height - BADGE_PX)) });
	}

	return placed;
}
