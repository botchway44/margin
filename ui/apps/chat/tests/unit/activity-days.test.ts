import { afterEach, describe, expect, it } from 'vitest';
import { activityQuery, clampDay, dayLabel, dayRange, fromInputValue, HISTORY_DAYS, isSameDay, shiftDay, toInputValue } from '#lib/utils/activity-days.ts';

// C-237: the big model-activity dialog can look at a past day. These are the day maths (local days, not 24-hour blocks).
const originalTz = process.env.TZ;

afterEach(() => {
	process.env.TZ = originalTz;
});

describe('dayRange', () => {
	it('runs from local midnight to the next local midnight, in unix seconds', () => {
		process.env.TZ = 'Africa/Accra';
		const { end, start } = dayRange(new Date(2026, 11, 8, 15, 30));

		expect(start).toBe(Date.UTC(2026, 11, 8) / 1000);
		expect(end - start).toBe(86400);
	});

	it('is 23 hours on the day the clocks go forward and 25 on the day they go back', () => {
		process.env.TZ = 'America/New_York';
		const forward = dayRange(new Date(2026, 2, 8, 12));
		const back = dayRange(new Date(2026, 10, 1, 12));

		expect((forward.end - forward.start) / 3600).toBe(23);
		expect((back.end - back.start) / 3600).toBe(25);
	});

	it('starts at local midnight even late in the evening', () => {
		process.env.TZ = 'Asia/Kolkata';
		expect(dayRange(new Date(2026, 11, 8, 23, 59)).start).toBe(new Date(2026, 11, 8).getTime() / 1000);
	});
});

describe('shiftDay and clampDay', () => {
	it('moves by whole calendar days, across a month end and a clock change', () => {
		process.env.TZ = 'America/New_York';
		expect(toInputValue(shiftDay(new Date(2026, 11, 31, 9), 1))).toBe('2027-01-01');
		expect(toInputValue(shiftDay(new Date(2026, 2, 8, 9), 1))).toBe('2026-03-09');
		expect(toInputValue(shiftDay(new Date(2026, 2, 9, 9), -1))).toBe('2026-03-08');
	});

	it('never goes past today or further back than 30 days', () => {
		const now = new Date(2026, 11, 10, 14);

		expect(HISTORY_DAYS).toBe(30);
		expect(toInputValue(clampDay(new Date(2026, 11, 20), now))).toBe('2026-12-10');
		expect(toInputValue(clampDay(new Date(2026, 9, 1), now))).toBe('2026-11-10');
		expect(toInputValue(clampDay(new Date(2026, 11, 3), now))).toBe('2026-12-03');
	});
});

describe('input values', () => {
	it('round-trips a date as a local day', () => {
		const day = fromInputValue('2026-12-08');

		expect(day && toInputValue(day)).toBe('2026-12-08');
		expect(day?.getHours()).toBe(0);
	});

	it('refuses text that is not a date', () => {
		expect(fromInputValue('')).toBeNull();
		expect(fromInputValue('banana')).toBeNull();
		expect(fromInputValue('2026-13-45')).toBeNull();
	});
});

describe('labels and the request', () => {
	it('names the day with its weekday', () => {
		expect(dayLabel(new Date(2026, 11, 8), 'en-GB')).toBe('Tuesday 8 Dec');
	});

	it('knows the same day whatever the hour', () => {
		expect(isSameDay(new Date(2026, 11, 8, 1), new Date(2026, 11, 8, 23))).toBe(true);
		expect(isSameDay(new Date(2026, 11, 8), new Date(2026, 11, 9))).toBe(false);
	});

	it('asks for the live window with no end, and a past day with its whole span and end', () => {
		expect(activityQuery({ day: null, live: 600, points: 400 })).toBe('window=600&points=400');
		process.env.TZ = 'Africa/Accra';

		const { end } = dayRange(new Date(2026, 11, 8));

		expect(activityQuery({ day: new Date(2026, 11, 8, 10), live: 600, points: 400 })).toBe(`window=86400&points=400&end=${end}`);
	});
});
