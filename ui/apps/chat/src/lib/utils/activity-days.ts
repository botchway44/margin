/**
 * The day maths of the big model-activity dialog (C-237): a past day is the person's LOCAL day, midnight to midnight
 * (23 or 25 hours when the clocks change), and the store keeps 30 days.
 */
export const HISTORY_DAYS = 30;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** the same time on another calendar day, counted in calendar days (not 24-hour blocks, so a clock change cannot slip it) */
export function shiftDay(day: Date, days: number): Date {
	return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
}

export function isSameDay(a: Date, b: Date): boolean {
	return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** local midnight to the next local midnight, in unix seconds */
export function dayRange(day: Date): { start: number; end: number } {
	return { end: shiftDay(day, 1).getTime() / 1000, start: startOfDay(day).getTime() / 1000 };
}

/** the nearest day the store can answer for: not after today, not before 30 days ago */
export function clampDay(day: Date, now: Date): Date {
	const newest = startOfDay(now);
	const oldest = shiftDay(newest, -HISTORY_DAYS);
	const wanted = startOfDay(day);

	return wanted > newest ? newest : wanted < oldest ? oldest : wanted;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** yyyy-mm-dd, what a date input holds */
export function toInputValue(day: Date): string {
	return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

export function fromInputValue(value: string): Date | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

	if (!match) return null;

	const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
	const day = new Date(year, month - 1, date);

	return day.getFullYear() === year && day.getMonth() === month - 1 && day.getDate() === date ? day : null;
}

/** "Tuesday 8 Dec": weekday, day, month, in that order whatever the locale (the words follow the locale) */
export function dayLabel(day: Date, locale?: string): string {
	const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options).format(day);

	return `${part({ weekday: 'long' })} ${part({ day: 'numeric' })} ${part({ month: 'short' })}`;
}

/** the store request: the live range (no `end`), or one whole past day ending at its midnight */
export function activityQuery(args: { day: Date | null; live: number; points: number }): string {
	if (!args.day) return `window=${args.live}&points=${args.points}`;

	const { end, start } = dayRange(args.day);

	return `window=${end - start}&points=${args.points}&end=${end}`;
}
