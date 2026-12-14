// Select and ask, S2: found in the real-app run: the number of a drawing's box sat on the number of a small area inside it, and the one underneath could not be pressed.
import { BADGE_PX, badgeSpots } from '#lib/utils/picture/badges.ts';
import { describe, expect, it } from 'vitest';

describe('badgeSpots: numbers on a picture never sit on one another', () => {
	it('numbers that are far apart stay where they want to be', () => {
		expect(badgeSpots([{ x: 10, y: 10 }, { x: 200, y: 100 }], 400, 300)).toEqual([{ x: 10, y: 10 }, { x: 200, y: 100 }]);
	});

	it('a number on top of an earlier one moves right by one badge, and the earlier one never moves', () => {
		const [a, b] = badgeSpots([{ x: 40, y: 40 }, { x: 44, y: 46 }], 400, 300);

		expect(a).toEqual({ x: 40, y: 40 });
		expect(b.x).toBeGreaterThanOrEqual(40 + BADGE_PX);
		expect(b.y).toBe(46);
	});

	it('three on one spot all end up apart', () => {
		const spots = badgeSpots([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }], 400, 300);

		for (let i = 0; i < spots.length; i++)
			for (let j = i + 1; j < spots.length; j++) expect(Math.abs(spots[i].x - spots[j].x) >= BADGE_PX || Math.abs(spots[i].y - spots[j].y) >= BADGE_PX).toBe(true);
	});

	it('at the right edge a number goes down a row instead of off the picture, and every number stays inside', () => {
		const spots = badgeSpots([{ x: 380, y: 10 }, { x: 380, y: 12 }], 400, 300);

		expect(spots.every((s) => s.x >= 0 && s.x <= 400 - BADGE_PX && s.y >= 0 && s.y <= 300 - BADGE_PX)).toBe(true);
		expect(spots[1].y).toBeGreaterThanOrEqual(10 + BADGE_PX);
	});
});
