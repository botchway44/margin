import { describe, expect, it } from 'vitest';
import { laterUntil, needsRow, NEEDS_FIRST } from '#lib/utils/needs-you.ts';
import type { NeedsListing } from '#lib/utils/needs-you.ts';

describe('laterUntil', () => {
	it('gives the same day 08:00 when the local hour is before 05:00', () => {
		const now = new Date(2026, 0, 15, 4, 30);
		const result = laterUntil(now);
		const expected = new Date(2026, 0, 15, 8, 0).getTime() / 1000;

		expect(result).toBe(expected);
	});

	it('gives the next day 08:00 at 05:00, 23:59, and across spring-forward', () => {
		const at05 = new Date(2026, 0, 15, 5, 0);
		const at2359 = new Date(2026, 0, 15, 23, 59);
		const springForward = new Date(2026, 2, 8, 12, 0);

		expect(laterUntil(at05)).toBe(new Date(2026, 0, 16, 8, 0).getTime() / 1000);
		expect(laterUntil(at2359)).toBe(new Date(2026, 0, 16, 8, 0).getTime() / 1000);
		expect(laterUntil(springForward)).toBe(new Date(2026, 2, 9, 8, 0).getTime() / 1000);
	});

	it('returns an integer greater than now/1000', () => {
		const now = new Date(2026, 0, 15, 12, 0);
		const result = laterUntil(now);

		expect(Number.isInteger(result)).toBe(true);
		expect(result).toBeGreaterThan(now.getTime() / 1000);
	});
});

describe('needsRow', () => {
	it('returns empty shown and zero more for null or empty listing', () => {
		expect(needsRow(null)).toEqual({ shown: [], more: 0 });
		expect(needsRow({ items: [], total: 0 })).toEqual({ shown: [], more: 0 });
	});

	it('shows 1 item with more 0 when there is 1 item', () => {
		const listing: NeedsListing = { items: [{ id: '1', title: 'Task 1' }], total: 1 };
		const result = needsRow(listing);

		expect(result.shown.length).toBe(1);
		expect(result.more).toBe(0);
	});

	it('shows 3 items with more 0 when total is 3', () => {
		const listing: NeedsListing = { items: [{ id: '1', title: 'A' }, { id: '2', title: 'B' }, { id: '3', title: 'C' }], total: 3 };
		const result = needsRow(listing);

		expect(result.shown.length).toBe(3);
		expect(result.more).toBe(0);
	});

	it('shows 3 items with more 7 when total is 10', () => {
		const listing: NeedsListing = { items: [{ id: '1', title: 'A' }, { id: '2', title: 'B' }, { id: '3', title: 'C' }], total: 10 };
		const result = needsRow(listing);

		expect(result.shown.length).toBe(3);
		expect(result.more).toBe(7);
	});

	it('shows only first 3 items with more 2 when 5 items given with total 5', () => {
		const listing: NeedsListing = { items: [{ id: '1', title: 'A' }, { id: '2', title: 'B' }, { id: '3', title: 'C' }, { id: '4', title: 'D' }, { id: '5', title: 'E' }], total: 5 };
		const result = needsRow(listing);

		expect(result.shown.length).toBe(3);
		expect(result.more).toBe(2);
	});
});