/**
 * Date range maths for the model-activity chart: a range of whole local days (from <= to, both inclusive),
 * clamped to the 30-day history window, with helpers for spans, queries, labels, presets, and today detection.
 */
import {
	clampDay,
	dayLabel,
	dayRange,
	HISTORY_DAYS,
	isSameDay,
	shiftDay
} from './activity-days.ts';

export type ActivityRange = { from: Date; to: Date };

/** Clamp each end of the range to the 30-day history window (not after today, not before 30 days ago); swap if reversed; cap the span at 30 days (today plus the 29 before), counted in calendar days. */
export function clampRange(range: ActivityRange, now: Date): ActivityRange {
	let from = clampDay(range.from, now);
	let to = clampDay(range.to, now);

	if (from > to) [from, to] = [to, from];

	// Count calendar days, never 24-hour blocks, so a clock change cannot slip the cap.
	const oldest = shiftDay(to, -(HISTORY_DAYS - 1));

	return from < oldest ? { from: oldest, to } : { from, to };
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

/** How many chart points to request: about one per 5 minutes, up to max, never below 60. A 1-day span gives 288, a 30-day span gives 400. */
export function rangePoints(range: ActivityRange, max = 400): number {
	const { end, start } = rangeSpan(range);
	const points = Math.ceil((end - start) / 300);

	return Math.min(Math.max(points, 60), max);
}

/** Human-readable label: one day -> dayLabel; several days -> '8 Dec to 12 Dec', with the year only when the two dates are in different years. */
export function rangeLabel(range: ActivityRange, locale?: string): string {
	if (isSameDay(range.from, range.to)) return dayLabel(range.from, locale);

	const part = (options: Intl.DateTimeFormatOptions, day: Date) =>
		new Intl.DateTimeFormat(locale, options).format(day);
	const short = (day: Date) => part({ day: 'numeric', month: 'short' }, day);

	if (range.from.getFullYear() === range.to.getFullYear())
		return `${short(range.from)} to ${short(range.to)}`;

	return `${short(range.from)} ${part({ year: 'numeric' }, range.from)} to ${short(range.to)} ${part({ year: 'numeric' }, range.to)}`;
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
