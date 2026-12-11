import type { Picking } from '#lib/utils/calendar-grid.ts';
import {
	inRange,
	isDisabled,
	monthGrid,
	monthLabel,
	moveFocus,
	pickDay,
	shiftMonth,
	weekdayNames
} from '#lib/utils/calendar-grid.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const originalTz = process.env.TZ;

afterEach(() => {
	process.env.TZ = originalTz;
});

describe('monthGrid', () => {
	it('December 2026 has 6 rows of 7, first cell Mon 30 Nov (weekStart=1) or Sun 29 Nov (weekStart=0)', () => {
		const grid1 = monthGrid(2026, 11, 1);

		expect(grid1).toHaveLength(6);
		expect(grid1[0]).toHaveLength(7);
		expect(grid1[0][0].getFullYear()).toBe(2026);
		expect(grid1[0][0].getMonth()).toBe(10); // November
		expect(grid1[0][0].getDate()).toBe(30);
		expect(grid1[0][0].getDay()).toBe(1); // Monday

		const grid0 = monthGrid(2026, 11, 0);

		expect(grid0[0][0].getMonth()).toBe(10);
		expect(grid0[0][0].getDate()).toBe(29);
		expect(grid0[0][0].getDay()).toBe(0); // Sunday
	});

	it('February 2028 (leap year) contains 29 Feb', () => {
		const grid = monthGrid(2028, 1, 1);
		const allDays = grid.flat();
		const feb29 = allDays.find((d) => d.getMonth() === 1 && d.getDate() === 29);

		expect(feb29).toBeDefined();
		expect(feb29!.getFullYear()).toBe(2028);
	});

	it('all grid days are at local midnight even in TZ=America/New_York around clock change', () => {
		process.env.TZ = 'America/New_York';
		const grid = monthGrid(2026, 2, 1); // March 2026, DST starts March 8
		const allDays = grid.flat();

		for (const day of allDays) {
			expect(day.getHours()).toBe(0);
			expect(day.getMinutes()).toBe(0);
			expect(day.getSeconds()).toBe(0);
		}
	});
});

describe('shiftMonth', () => {
	it('crosses years both ways', () => {
		expect(shiftMonth(2026, 11, 1)).toEqual({ month: 0, year: 2027 });
		expect(shiftMonth(2027, 0, -1)).toEqual({ month: 11, year: 2026 });
		expect(shiftMonth(2026, 0, -13)).toEqual({ month: 11, year: 2024 });
		expect(shiftMonth(2026, 5, 18)).toEqual({ month: 11, year: 2027 });
	});
});

describe('monthLabel', () => {
	it('formats December 2026', () => {
		expect(monthLabel(2026, 11, 'en-US')).toBe('December 2026');
	});
});

describe('pickDay', () => {
	it('full cycle: first click, second click later, second click earlier swaps, third click restarts, same-day twice = one-day range', () => {
		const d1 = new Date(2026, 11, 10);
		const d2 = new Date(2026, 11, 15);
		const d3 = new Date(2026, 11, 5);

		// First click: start range
		let state: Picking = pickDay({ from: null, to: null }, d1);

		expect(state).toEqual({ from: d1, to: null });

		// Second click later: complete range
		state = pickDay(state, d2);
		expect(state).toEqual({ from: d1, to: d2 });

		// Third click: restart
		state = pickDay(state, d3);
		expect(state).toEqual({ from: d3, to: null });

		// Second click earlier: swap
		const d4 = new Date(2026, 11, 3);

		state = pickDay({ from: d2, to: null }, d4);
		expect(state).toEqual({ from: d4, to: d2 });

		// Same day twice: one-day range
		state = pickDay({ from: d1, to: null }, d1);
		expect(state).toEqual({ from: d1, to: d1 });
	});
});

describe('inRange', () => {
	it('works with hover when only from is set', () => {
		const from = new Date(2026, 11, 10);
		const hover = new Date(2026, 11, 15);
		const state: Picking = { from, to: null };

		expect(inRange(new Date(2026, 11, 12), state, hover)).toBe(true);
		expect(inRange(new Date(2026, 11, 10), state, hover)).toBe(true);
		expect(inRange(new Date(2026, 11, 15), state, hover)).toBe(true);
		expect(inRange(new Date(2026, 11, 16), state, hover)).toBe(false);
		expect(inRange(new Date(2026, 11, 9), state, hover)).toBe(false);
	});
});

describe('inRange for a finished range', () => {
	it('includes both ends and nothing outside', () => {
		const state: Picking = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 10) };

		expect(inRange(new Date(2026, 11, 8), state)).toBe(true);
		expect(inRange(new Date(2026, 11, 9), state)).toBe(true);
		expect(inRange(new Date(2026, 11, 10), state)).toBe(true);
		expect(inRange(new Date(2026, 11, 7), state)).toBe(false);
		expect(inRange(new Date(2026, 11, 11), state)).toBe(false);
	});
});

describe('isDisabled', () => {
	it('boundaries are inclusive of min and max', () => {
		const min = new Date(2026, 11, 5);
		const max = new Date(2026, 11, 20);

		expect(isDisabled(new Date(2026, 11, 5), min, max)).toBe(false);
		expect(isDisabled(new Date(2026, 11, 20), min, max)).toBe(false);
		expect(isDisabled(new Date(2026, 11, 4), min, max)).toBe(true);
		expect(isDisabled(new Date(2026, 11, 21), min, max)).toBe(true);
		expect(isDisabled(new Date(2026, 11, 10), min, max)).toBe(false);
	});
});

describe('weekdayNames', () => {
	it('returns seven short names starting Monday or Sunday', () => {
		const mon = weekdayNames(1, 'en-US');

		expect(mon).toHaveLength(7);
		expect(mon[0]).toBe('Mon');
		expect(mon[6]).toBe('Sun');

		const sun = weekdayNames(0, 'en-US');

		expect(sun[0]).toBe('Sun');
		expect(sun[6]).toBe('Sat');
	});
});

describe('moveFocus (keyboard)', () => {
	// built per test: the other tests here change TZ, and a Date made at load time would keep the old one
	let min = new Date(0);
	let max = new Date(0);
	let from = new Date(0);

	beforeEach(() => {
		process.env.TZ = originalTz ?? 'Africa/Accra';
		min = new Date(2026, 10, 12);
		max = new Date(2026, 11, 12);
		from = new Date(2026, 11, 8);
	});

	it('arrows move by a day and by a week', () => {
		expect(moveFocus(from, 'ArrowLeft', min, max)).toEqual(new Date(2026, 11, 7));
		expect(moveFocus(from, 'ArrowRight', min, max)).toEqual(new Date(2026, 11, 9));
		expect(moveFocus(from, 'ArrowUp', min, max)).toEqual(new Date(2026, 11, 1));
		expect(moveFocus(from, 'ArrowDown', min, max)).toEqual(new Date(2026, 11, 12));
	});

	it('stops at the last day and at the oldest kept day', () => {
		expect(moveFocus(max, 'ArrowRight', min, max)).toEqual(max);
		expect(moveFocus(min, 'ArrowLeft', min, max)).toEqual(min);
	});

	it('page keys move a month, Home and End the week', () => {
		expect(moveFocus(from, 'PageUp', min, max)).toEqual(new Date(2026, 10, 12));
		expect(moveFocus(new Date(2026, 10, 20), 'PageDown', min, max)).toEqual(max);
		expect(moveFocus(new Date(2026, 11, 9), 'Home', min, max)).toEqual(new Date(2026, 11, 7));
		expect(moveFocus(new Date(2026, 11, 9), 'End', min, max)).toEqual(max);
	});

	it('ignores other keys', () => {
		expect(moveFocus(from, 'a', min, max)).toBeNull();
	});
});
