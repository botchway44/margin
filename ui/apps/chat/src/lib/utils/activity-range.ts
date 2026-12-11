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
import { isDisabled, pickDay,type Picking } from './calendar-grid.ts';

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

/** The request's end: local midnight after the last day, but never later than now (the store cannot see the future, and a window that ended "tomorrow" would start late). */
export function rangeEnd(range: ActivityRange, nowSecs?: number): number {
	const { end } = rangeSpan(range);

	return nowSecs === undefined ? end : Math.min(end, Math.floor(nowSecs));
}

/** Query string for the range: window=<end-start>&points=<points>&end=<end>. Pass nowSecs for a range that reaches today. */
export function rangeQuery(range: ActivityRange, points: number, nowSecs?: number): string {
	const end = rangeEnd(range, nowSecs);

	return `window=${end - rangeSpan(range).start}&points=${points}&end=${end}`;
}

/** How many chart points to request: about one per 5 minutes, up to max, never below 60. A 1-day span gives 288, a 30-day span gives 400. */
export function rangePoints(range: ActivityRange, max = 400): number {
	const { end, start } = rangeSpan(range);
	const points = Math.ceil((end - start) / 300);

	return Math.min(Math.max(points, 60), max);
}

/** "8 Dec": day then month, in that order whatever the locale (the month name follows the locale). */
export function shortDay(day: Date, locale?: string): string {
	const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options).format(day);

	return `${part({ day: 'numeric' })} ${part({ month: 'short' })}`;
}

/** Human-readable label: one day -> dayLabel; several days -> '8 Dec to 12 Dec', with the year only when the two dates are in different years. */
export function rangeLabel(range: ActivityRange, locale?: string): string {
	if (isSameDay(range.from, range.to)) return dayLabel(range.from, locale);

	if (range.from.getFullYear() === range.to.getFullYear())
		return `${shortDay(range.from, locale)} to ${shortDay(range.to, locale)}`;

	const year = (day: Date) => new Intl.DateTimeFormat(locale, { year: 'numeric' }).format(day);

	return `${shortDay(range.from, locale)} ${year(range.from)} to ${shortDay(range.to, locale)} ${year(range.to)}`;
}

/** How many calendar days the range covers, both ends included. */
export function rangeDays(range: ActivityRange): number {
	let count = 1;

	for (let day = range.from; day < range.to; day = shiftDay(day, 1)) count++;

	return count;
}

/** The first and last day the picker lets a person choose: the days the store keeps, up to today. */
export function pickerBounds(now: Date): { min: Date; max: Date } {
	return { max: clampDay(now, now), min: clampDay(shiftDay(now, -HISTORY_DAYS), now) };
}

/**
 * One click in the picker. The first click starts a range, the second finishes it (backwards is fine) and cuts it to 30 days
 * when it is longer, with a plain sentence saying so. A day outside the kept history changes nothing.
 */
export function pickInRange(
	state: Picking,
	day: Date,
	now: Date,
	locale?: string
): { picking: Picking; range: ActivityRange | null; note: string } {
	const { max, min } = pickerBounds(now);

	if (isDisabled(day, min, max))
		return { note: `Only the last ${HISTORY_DAYS} days are kept.`, picking: state, range: null };

	const picking = pickDay(state, new Date(day.getFullYear(), day.getMonth(), day.getDate()));

	if (!picking.from || !picking.to) return { note: '', picking, range: null };

	const asked = { from: picking.from, to: picking.to };
	const range = clampRange(asked, now);
	const requested = rangeDays(asked);
	const note =
		requested > HISTORY_DAYS
			? `You chose ${requested} days. The longest range is ${HISTORY_DAYS} days, so it starts on ${shortDay(range.from, locale)}.`
			: '';

	return { note, picking, range };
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
