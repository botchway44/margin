import { isSameDay, shiftDay } from './activity-days.ts';

/** A six-row calendar grid (42 local-midnight days) for the given month, starting on the weekStart weekday on or before the 1st. */
export function monthGrid(year: number, month: number, weekStart: 0 | 1 = 1): Date[][] {
	const first = new Date(year, month, 1);
	const offset = (first.getDay() - weekStart + 7) % 7;
	const start = shiftDay(first, -offset);
	const rows: Date[][] = [];

	for (let r = 0; r < 6; r++) {
		const row: Date[] = [];

		for (let c = 0; c < 7; c++) {
			row.push(shiftDay(start, r * 7 + c));
		}
		rows.push(row);
	}

	return rows;
}

/** Returns the year and month after shifting by the given number of months (can be negative or cross year boundaries). */
export function shiftMonth(
	year: number,
	month: number,
	by: number
): { year: number; month: number } {
	const total = year * 12 + month + by;

	return { month: total % 12, year: Math.floor(total / 12) };
}

/** Returns a human-readable month-and-year label like "December 2026" using Intl.DateTimeFormat. */
export function monthLabel(year: number, month: number, locale?: string): string {
	return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
		new Date(year, month, 1)
	);
}

/** The state of a two-click date-range picker: from and to are either null or a local day. */
export type Picking = { from: Date | null; to: Date | null };

/** Click logic for a range picker: starts a new range, completes one (swapping if needed), or restarts after a finished range. */
export function pickDay(state: Picking, day: Date): Picking {
	if (!state.from || (state.from && state.to)) {
		return { from: day, to: null };
	}

	if (isSameDay(day, state.from)) {
		return { from: day, to: day };
	}

	return day < state.from ? { from: day, to: state.from } : { from: state.from, to: day };
}

/** True when the day falls within the from..to range (inclusive), or within from..hover when only from is set. */
export function inRange(day: Date, state: Picking, hover: Date | null = null): boolean {
	if (state.from && state.to) {
		return day >= state.from && day <= state.to;
	}

	if (state.from && hover) {
		const lo = state.from < hover ? state.from : hover;
		const hi = state.from < hover ? hover : state.from;

		return day >= lo && day <= hi;
	}

	return false;
}

/** True when the day is before min or after max, compared as whole local days (min and max are inclusive). */
export function isDisabled(day: Date, min: Date, max: Date): boolean {
	const d = new Date(day.getFullYear(), day.getMonth(), day.getDate());
	const lo = new Date(min.getFullYear(), min.getMonth(), min.getDate());
	const hi = new Date(max.getFullYear(), max.getMonth(), max.getDate());

	return d < lo || d > hi;
}

/** Returns seven short weekday names (e.g. Mon..Sun or Sun..Sat) via Intl.DateTimeFormat with weekday: 'short'. */
export function weekdayNames(weekStart: 0 | 1 = 1, locale?: string): string[] {
	const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short' });
	const names: string[] = [];

	for (let i = 0; i < 7; i++) {
		const day = new Date(2024, 0, weekStart + i);

		names.push(fmt.format(day));
	}

	return names;
}

const FOCUS_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'];

/** Where the keyboard focus goes from a day in the grid (arrows: day and week, page keys: month, Home and End: the week's ends), kept inside min..max. Null for any other key. */
export function moveFocus(day: Date, key: string, min: Date, max: Date, weekStart: 0 | 1 = 1): Date | null {
	if (!FOCUS_KEYS.includes(key)) return null;

	const offset = (day.getDay() - weekStart + 7) % 7;
	const month = shiftMonth(day.getFullYear(), day.getMonth(), key === 'PageUp' ? -1 : 1);
	// a month later or earlier on the same date, or its last day when that month is shorter
	const monthly = new Date(month.year, month.month, Math.min(day.getDate(), new Date(month.year, month.month + 1, 0).getDate()));
	const wanted =
		key === 'ArrowLeft' ? shiftDay(day, -1)
		: key === 'ArrowRight' ? shiftDay(day, 1)
		: key === 'ArrowUp' ? shiftDay(day, -7)
		: key === 'ArrowDown' ? shiftDay(day, 7)
		: key === 'Home' ? shiftDay(day, -offset)
		: key === 'End' ? shiftDay(day, 6 - offset)
		: monthly;

	return wanted < min ? min : wanted > max ? max : wanted;
}
