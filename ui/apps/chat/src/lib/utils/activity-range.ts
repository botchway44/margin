/**
 * Date range maths for the model-activity chart: a range of whole local days (from <= to, both inclusive),
 * clamped to the 30-day history window, with helpers for spans, queries, labels, presets, and today detection.
 */
import { clampDay, dayLabel, dayRange, isSameDay, shiftDay } from './activity-days.ts';

export type ActivityRange = { from: Date; to: Date };

/** Clamp each end of the range to the 30-day history window (not after today, not before 30 days ago); swap if reversed. */
export function clampRange(range: ActivityRange, now: Date): ActivityRange {
	const from = clampDay(range.from, now);
	const to = clampDay(range.to, now);

	return from > to ? { from: to, to: from } : { from, to };
}

/** Unix seconds from local midnight of from to local midnight after to (inclusive end). */
export function rangeSpan(range: ActivityRange): { start: number; end: number } {
	return { end: dayRange(range.to).end, start: dayRange(range.from).start };
}

/** Query string for the range: window=<end-start>&points=<points>&end=<end>. */
export function rangeQuery(range: ActivityRange, points: number): string {
	const { end, start } = rangeSpan(range);

	return `window=${end - start}&points=${points}&end=${end}`;
}

/** Human-readable label: one day -> dayLabel; several days -> 'from to to'. */
export function rangeLabel(range: ActivityRange, locale?: string): string {
	if (isSameDay(range.from, range.to)) return dayLabel(range.from, locale);

	return `${dayLabel(range.from, locale)} to ${dayLabel(range.to, locale)}`;
}

/** The last N days ending today: to = today, from = shiftDay(today, -(days-1)), clamped. */
export function presetRange(days: number, now: Date): ActivityRange {
	const to = clampDay(now, now);
	const from = clampDay(shiftDay(to, -(days - 1)), now);

	return { from, to };
}

/** The owner's three quick ranges: Today, 7 days, 30 days. */
export const PRESETS: readonly { label: string; days: number }[] = [
	{ days: 1, label: 'Today' },
	{ days: 7, label: '7 days' },
	{ days: 30, label: '30 days' }
];

/** True when both from and to are today (the live view). */
export function isToday(range: ActivityRange, now: Date): boolean {
	return isSameDay(range.from, now) && isSameDay(range.to, now);
}
