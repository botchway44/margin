import { HISTORY_DAYS, shiftDay, toInputValue } from '#lib/utils/activity-days.ts';
import {
	clampRange,
	isToday,
	pickerBounds,
	pickInRange,
	presetRange,
	PRESETS,
	rangeDays,
	rangeLabel,
	rangePoints,
	rangeQuery,
	rangeSpan
} from '#lib/utils/activity-range.ts';
import { afterEach, describe, expect, it } from 'vitest';

const originalTz = process.env.TZ;

afterEach(() => {
	process.env.TZ = originalTz;
});

describe('rangeSpan', () => {
	it('is 3 local days in a normal timezone', () => {
		process.env.TZ = 'Africa/Accra';
		const range = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 10) };
		const { end, start } = rangeSpan(range);

		expect(end - start).toBe(3 * 86400);
	});

	it('is 71 hours across a spring-forward clock change', () => {
		process.env.TZ = 'America/New_York';
		const range = { from: new Date(2026, 2, 7), to: new Date(2026, 2, 9) };
		const { end, start } = rangeSpan(range);

		expect((end - start) / 3600).toBe(71);
	});
});

describe('rangeSpan on the clock-change day itself', () => {
	it('a range ending on the spring-forward day is 23 hours, not 24', () => {
		process.env.TZ = 'America/New_York';
		const { end, start } = rangeSpan({ from: new Date(2026, 2, 8), to: new Date(2026, 2, 8) });

		expect((end - start) / 3600).toBe(23);
	});

	it('a range ending on the fall-back day is 25 hours', () => {
		process.env.TZ = 'America/New_York';
		const { end, start } = rangeSpan({ from: new Date(2026, 10, 1), to: new Date(2026, 10, 1) });

		expect((end - start) / 3600).toBe(25);
	});
});

describe('PRESETS', () => {
	it('are Today, 7 days and 30 days', () => {
		expect(PRESETS.map((p) => [p.label, p.days])).toEqual([
			['Today', 1],
			['7 days', 7],
			['30 days', 30]
		]);
	});
});

describe('rangeQuery', () => {
	it('has window, points, and end', () => {
		process.env.TZ = 'Africa/Accra';
		const range = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 8) };
		const query = rangeQuery(range, 400);

		expect(query).toContain('window=');
		expect(query).toContain('points=400');
		expect(query).toContain('end=');
	});
});

describe('clampRange', () => {
	it('clamps a 60-day-old from to 30 days ago and swaps reversed ends', () => {
		const now = new Date(2026, 11, 10, 14);
		const range = { from: new Date(2026, 9, 1), to: new Date(2026, 11, 5) };
		const clamped = clampRange(range, now);

		expect(toInputValue(clamped.from)).toBe(
			toInputValue(shiftDay(new Date(2026, 11, 10), -HISTORY_DAYS))
		);
		expect(toInputValue(clamped.to)).toBe('2026-12-05');

		const reversed = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 5) };
		const swapped = clampRange(reversed, now);

		expect(swapped.from.getTime()).toBe(swapped.to.getTime() - 3 * 86400 * 1000);
	});

	it('keeps a 30-day range', () => {
		const now = new Date(2026, 11, 10, 14);
		const clamped = clampRange({ from: new Date(2026, 10, 11), to: new Date(2026, 11, 10) }, now);

		expect(toInputValue(clamped.from)).toBe('2026-11-11');
		expect(toInputValue(clamped.to)).toBe('2026-12-10');
	});

	it('caps 31 days to 30, keeping the end and moving the start', () => {
		const now = new Date(2026, 11, 10, 14);
		const clamped = clampRange({ from: new Date(2026, 10, 10), to: new Date(2026, 11, 10) }, now);

		expect(toInputValue(clamped.from)).toBe('2026-11-11');
		expect(toInputValue(clamped.to)).toBe('2026-12-10');
	});

	it('swaps when from is after to', () => {
		const now = new Date(2026, 11, 10, 14);
		const clamped = clampRange({ from: new Date(2026, 11, 8), to: new Date(2026, 11, 5) }, now);

		expect(toInputValue(clamped.from)).toBe('2026-12-05');
		expect(toInputValue(clamped.to)).toBe('2026-12-08');
	});

	it('clamps a future range to today', () => {
		const now = new Date(2026, 11, 10, 14);
		const clamped = clampRange({ from: new Date(2026, 11, 15), to: new Date(2026, 11, 20) }, now);

		expect(toInputValue(clamped.from)).toBe('2026-12-10');
		expect(toInputValue(clamped.to)).toBe('2026-12-10');
	});

	it('clamps a range older than 30 days', () => {
		const now = new Date(2026, 11, 10, 14);
		const clamped = clampRange({ from: new Date(2026, 9, 1), to: new Date(2026, 10, 15) }, now);

		expect(toInputValue(clamped.from)).toBe('2026-11-10');
		expect(toInputValue(clamped.to)).toBe('2026-11-15');
	});

	it('keeps one day', () => {
		const now = new Date(2026, 11, 10, 14);
		const clamped = clampRange({ from: new Date(2026, 11, 8), to: new Date(2026, 11, 8) }, now);

		expect(toInputValue(clamped.from)).toBe('2026-12-08');
		expect(toInputValue(clamped.to)).toBe('2026-12-08');
	});

	it('caps a 30-day range across the November clock change in calendar days, not 24-hour blocks', () => {
		process.env.TZ = 'America/New_York';
		const now = new Date(2026, 10, 30, 14);
		const clamped = clampRange({ from: new Date(2026, 9, 30), to: new Date(2026, 10, 30) }, now);

		expect(toInputValue(clamped.from)).toBe('2026-11-01');
		expect(toInputValue(clamped.to)).toBe('2026-11-30');
		expect(clamped.from.getTime()).toBe(new Date(2026, 10, 1).getTime());

		const { end, start } = rangeSpan(clamped);

		expect((end - start) / 3600).toBe(30 * 24 + 1);
	});
});

describe('presetRange', () => {
	it('has 7 calendar days ending today', () => {
		const now = new Date(2026, 11, 10, 14);
		const range = presetRange(7, now);

		expect(toInputValue(range.to)).toBe('2026-12-10');
		expect(toInputValue(range.from)).toBe('2026-12-04');
	});

	it('has from within HISTORY_DAYS', () => {
		const now = new Date(2026, 11, 10, 14);
		const range = presetRange(30, now);
		const oldest = shiftDay(new Date(2026, 11, 10), -(HISTORY_DAYS - 1));

		expect(range.from.getTime()).toBe(oldest.getTime());
	});
});

describe('isToday', () => {
	it('is true only for today..today', () => {
		const now = new Date(2026, 11, 10, 14);

		expect(isToday({ from: new Date(2026, 11, 10), to: new Date(2026, 11, 10) }, now)).toBe(true);
		expect(isToday({ from: new Date(2026, 11, 9), to: new Date(2026, 11, 10) }, now)).toBe(false);
		expect(isToday({ from: new Date(2026, 11, 10), to: new Date(2026, 11, 11) }, now)).toBe(false);
	});
});

describe('rangePoints', () => {
	it('is about one point per 5 minutes', () => {
		expect(rangePoints({ from: new Date(2026, 11, 8), to: new Date(2026, 11, 8) })).toBe(288);
	});

	it('never goes above max', () => {
		const month = { from: new Date(2026, 10, 11), to: new Date(2026, 11, 10) };

		expect(rangePoints(month)).toBe(400);
		expect(rangePoints(month, 500)).toBe(500);
	});
});

describe('rangeLabel', () => {
	it('shows one day vs several days', () => {
		const one = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 8) };
		const many = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 10) };

		expect(rangeLabel(one, 'en-GB')).toBe('Tuesday 8 Dec');
		expect(rangeLabel(many, 'en-GB')).toBe('8 Dec to 10 Dec');
	});

	it('adds the year only when the two dates are in different years', () => {
		expect(rangeLabel({ from: new Date(2026, 11, 8), to: new Date(2027, 0, 3) }, 'en-GB')).toBe(
			'8 Dec 2026 to 3 Jan 2027'
		);
		expect(rangeLabel({ from: new Date(2026, 10, 11), to: new Date(2026, 11, 10) }, 'en-GB')).toBe(
			'11 Nov to 10 Dec'
		);
	});
});

describe('rangeQuery reaching today', () => {
	it('stops at now, so a range ending today asks for the days up to this minute, not a future midnight', () => {
		process.env.TZ = 'Africa/Accra';
		const now = new Date(2026, 11, 12, 14, 30);
		const range = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 12) };
		const nowSecs = Math.floor(now.getTime() / 1000);
		const query = new URLSearchParams(rangeQuery(range, 400, nowSecs));

		expect(Number(query.get('end'))).toBe(nowSecs);
		expect(Number(query.get('window'))).toBe(nowSecs - rangeSpan(range).start);
	});

	it('keeps the whole last midnight for a range that ended before today', () => {
		process.env.TZ = 'Africa/Accra';
		const nowSecs = Math.floor(new Date(2026, 11, 12, 14, 30).getTime() / 1000);
		const range = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 10) };
		const query = new URLSearchParams(rangeQuery(range, 400, nowSecs));

		expect(Number(query.get('end'))).toBe(rangeSpan(range).end);
	});
});

describe('rangeDays', () => {
	it('counts both ends', () => {
		expect(rangeDays({ from: new Date(2026, 11, 8), to: new Date(2026, 11, 8) })).toBe(1);
		expect(rangeDays({ from: new Date(2026, 11, 8), to: new Date(2026, 11, 12) })).toBe(5);
	});

	it('counts calendar days across a clock change', () => {
		expect(rangeDays({ from: new Date(2026, 2, 7), to: new Date(2026, 2, 10) })).toBe(4);
	});
});

describe('pickerBounds', () => {
	it('runs from 30 days ago to today, the days the store keeps', () => {
		const now = new Date(2026, 11, 12, 9);
		const { max, min } = pickerBounds(now);

		expect(toInputValue(max)).toBe('2026-12-12');
		expect(toInputValue(min)).toBe(toInputValue(shiftDay(now, -HISTORY_DAYS)));
	});
});

describe('pickInRange (two clicks)', () => {
	const now = new Date(2026, 11, 12, 9);
	const empty = { from: null, to: null };

	it('the first click only starts a range', () => {
		const result = pickInRange(empty, new Date(2026, 11, 8), now);

		expect(result.range).toBeNull();
		expect(result.picking.from).toEqual(new Date(2026, 11, 8));
		expect(result.note).toBe('');
	});

	it('the second click finishes it, start before end even when clicked backwards', () => {
		const first = pickInRange(empty, new Date(2026, 11, 10), now);
		const second = pickInRange(first.picking, new Date(2026, 11, 8), now);

		expect(second.range).toEqual({ from: new Date(2026, 11, 8), to: new Date(2026, 11, 10) });
		expect(second.note).toBe('');
	});

	it('clicking the same day twice is a one-day range', () => {
		const first = pickInRange(empty, new Date(2026, 11, 8), now);
		const second = pickInRange(first.picking, new Date(2026, 11, 8), now);

		expect(second.range).toEqual({ from: new Date(2026, 11, 8), to: new Date(2026, 11, 8) });
	});

	it('a range over 30 days is cut to 30 and says so in plain words', () => {
		const first = pickInRange(empty, shiftDay(now, -30), now);
		const second = pickInRange(first.picking, now, now);

		expect(rangeDays(second.range!)).toBe(30);
		expect(second.range!.to).toEqual(new Date(2026, 11, 12));
		expect(second.note).toBe('You chose 31 days. The longest range is 30 days, so it starts on 13 Nov.');
	});

	it('a day in the future or before the kept history is refused, nothing changes', () => {
		const tomorrow = pickInRange(empty, new Date(2026, 11, 13), now);
		const tooOld = pickInRange(empty, shiftDay(now, -31), now);

		expect(tomorrow.picking).toEqual(empty);
		expect(tomorrow.range).toBeNull();
		expect(tooOld.picking).toEqual(empty);
	});
});
