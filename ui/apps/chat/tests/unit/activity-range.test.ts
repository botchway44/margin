import { HISTORY_DAYS, shiftDay, toInputValue } from '#lib/utils/activity-days.ts';
import {
	clampRange,
	isToday,
	presetRange,
	PRESETS,
	rangeLabel,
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

describe('rangeLabel', () => {
	it('shows one day vs several days', () => {
		const one = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 8) };
		const many = { from: new Date(2026, 11, 8), to: new Date(2026, 11, 10) };

		expect(rangeLabel(one, 'en-GB')).toBe('Tuesday 8 Dec');
		expect(rangeLabel(many, 'en-GB')).toBe('Tuesday 8 Dec to Thursday 10 Dec');
	});
});
