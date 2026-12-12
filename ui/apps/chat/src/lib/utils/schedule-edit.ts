/**
 * Editing a scheduled job: the schedule picker (presets <-> the text the store keeps), a client-side copy of the store's schedule
 * rules (cron.py) so the person sees a mistake before saving, the next run time, the fields that changed, and whether the change
 * needs a new approval. The store stays the authority: it checks everything again, and its message is shown if it refuses.
 */
import { canonicalAccess, sameAccess, type Grant } from './connectors.ts';
import { scheduleText } from './schedule-label.ts';
import { describeError } from '#lib/services/store-error.ts';

export interface EditJob {
	name: string;
	prompt: string;
	schedule: string;
	report?: string;
	access?: Grant[];
}

export type PickerKind = 'minutes' | 'hours' | 'daily' | 'weekdays' | 'weekly' | 'idle' | 'custom';

export interface SchedulePicker {
	kind: PickerKind;
	/** The N of "every N minutes/hours". */
	n: number;
	/** "HH:MM", 24 hours. */
	time: string;
	/** 0 (Sunday) to 6 (Saturday). */
	day: number;
	/** The text of the Custom box: cron, "every 2h", or "at 2030-01-01 09:00". */
	cron: string;
}

/** What the dialog edits. */
export interface Draft {
	name: string;
	prompt: string;
	schedule: string;
	report: string;
	/** What the task may use (connectors). */
	access: Grant[];
}

/** The fields the store's update accepts that a change may carry (the job id goes beside them). */
export type Fields = Partial<Draft>;

export const MIN_GAP_SECONDS = 300;
export const MAX_PROMPT = 4000;
export const MAX_NAME = 80;
const MAX_SECONDS = 8 * 366 * 86400;
const UNIT_SECONDS: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };

const two = (n: number) => String(n).padStart(2, '0');

export function pickerToSchedule(picker: SchedulePicker): string {
	const [hour, minute] = picker.time.split(':').map(Number);
	const at = `${minute} ${hour}`;

	switch (picker.kind) {
		case 'minutes':
			return `every ${picker.n}m`;
		case 'hours':
			return `every ${picker.n}h`;
		case 'daily':
			return `${at} * * *`;
		case 'weekdays':
			return `${at} * * 1-5`;
		case 'weekly':
			return `${at} * * ${picker.day}`;
		case 'idle':
			return 'when idle';
		default:
			return picker.cron.trim();
	}
}

/** The picker that shows a stored schedule; anything that is not one of the presets is shown as Custom with its text kept. */
export function scheduleToPicker(schedule: string): SchedulePicker {
	const text = schedule.trim();
	const base: SchedulePicker = { cron: text, day: 1, kind: 'custom', n: 30, time: '09:00' };

	if (/^when\s+idle$/i.test(text)) return { ...base, cron: 'when idle', kind: 'idle' };

	const every = /^every (\d+)([mh])$/.exec(text);

	if (every && Number(every[1]) >= 1) return { ...base, kind: every[2] === 'm' ? 'minutes' : 'hours', n: Number(every[1]) };

	const cron = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(text);

	if (cron && Number(cron[1]) <= 59 && Number(cron[2]) <= 23) {
		const time = `${two(Number(cron[2]))}:${two(Number(cron[1]))}`;

		if (cron[3] === '*') return { ...base, kind: 'daily', time };

		if (cron[3] === '1-5') return { ...base, kind: 'weekdays', time };

		return { ...base, day: Number(cron[3]), kind: 'weekly', time };
	}

	return base;
}

interface Cron {
	minutes: number[];
	hours: number[];
	days: number[];
	months: number[];
	weekdays: number[];
	daysAny: boolean;
	weekdaysAny: boolean;
}

const MACROS: Record<string, string> = {
	'@annually': '0 0 1 1 *',
	'@daily': '0 0 * * *',
	'@hourly': '0 * * * *',
	'@midnight': '0 0 * * *',
	'@monthly': '0 0 1 * *',
	'@weekly': '0 0 * * 0',
	'@yearly': '0 0 1 1 *'
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** One cron field, with the store's rules and messages (cron.py `_field`); throws the message. */
function field(text: string, low: number, high: number, name: string, names: string[] = [], base = 0): { values: number[]; any: boolean } {
	const values = new Set<number>();
	let any = false;

	for (const part of text.split(',')) {
		if (!part) throw new Error(`${name}: empty item in '${text}'`);

		const [body, stepText] = part.split('/', 2);

		if (part.includes('/') && !/^\d+$/.test(stepText ?? '') || (stepText !== undefined && Number(stepText) < 1)) throw new Error(`${name}: the step in '${part}' must be a whole number from 1`);

		const step = stepText ? Number(stepText) : 1;
		const one = (token: string) => {
			const lower = token.trim().toLowerCase();

			if (names.includes(lower)) return names.indexOf(lower) + base;

			if (!/^\d+$/.test(lower)) throw new Error(`${name}: '${lower}' is not a number${names.length ? ' or a name' : ''}`);

			return Number(lower);
		};
		let first: number;
		let last: number;

		if (body === '*') {
			[first, last] = [low, high];
			any = any || step === 1;
		} else if (body.includes('-')) {
			const [a, b] = body.split('-', 2);

			[first, last] = [one(a), one(b)];
		} else {
			first = one(body);
			last = stepText ? high : first;
		}

		if (!(first >= low && first <= high && last >= low && last <= high)) throw new Error(`${name}: ${part} is outside ${low}-${high}`);

		if (first > last) throw new Error(`${name}: the range ${part} runs backwards`);

		for (let v = first; v <= last; v += step) values.add(name === 'day-of-week' ? v % 7 : v);
	}

	return { any, values: [...values].sort((a, b) => a - b) };
}

function parseCron(text: string): Cron {
	const fields = (MACROS[text.trim().toLowerCase()] ?? text).trim().split(/\s+/);

	if (fields.length !== 5) throw new Error('a cron expression has five fields: minute hour day-of-month month day-of-week (for example 0 9 * * 1-5)');

	const days = field(fields[2], 1, 31, 'day-of-month');
	const weekdays = field(fields[4], 0, 7, 'day-of-week', DAYS, 0);

	return {
		days: days.values,
		daysAny: days.any,
		hours: field(fields[1], 0, 23, 'hour').values,
		minutes: field(fields[0], 0, 59, 'minute').values,
		months: field(fields[3], 1, 12, 'month', MONTHS, 1).values,
		weekdays: weekdays.values,
		weekdaysAny: weekdays.any
	};
}

function duration(text: string): number {
	const match = /^\s*([0-9]{1,9})\s*([smhd])[a-z]*\s*$/i.exec(text);

	if (!match) throw new Error(`'${text.trim().slice(0, 40)}' is not a length of time: use a number and s, m, h or d (30m, 2h, 1d)`);

	const seconds = Number(match[1]) * UNIT_SECONDS[match[2].toLowerCase()];

	if (seconds > MAX_SECONDS) throw new Error('that is more than eight years');

	return seconds;
}

/** Every moment (epoch seconds) a cron fires after `from`, earliest first, up to `limit` of them, looking about a year ahead. */
function cronFires(spec: Cron, from: number, limit: number): number[] {
	const out: number[] = [];
	const day = new Date(from * 1000);

	day.setHours(0, 0, 0, 0);

	for (let i = 0; i < 400 && out.length < limit; i++, day.setDate(day.getDate() + 1)) {
		const dayOk = spec.daysAny || spec.weekdaysAny ? spec.days.includes(day.getDate()) && spec.weekdays.includes(day.getDay()) : spec.days.includes(day.getDate()) || spec.weekdays.includes(day.getDay());

		if (!dayOk || !spec.months.includes(day.getMonth() + 1)) continue;

		for (const hour of spec.hours)
			for (const minute of spec.minutes) {
				const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime() / 1000;

				if (at > from && out.length < limit) out.push(at);
			}
	}

	return out;
}

/** The store's schedule rules (cron.py parse_schedule); the message it would give, or null when the schedule is fine. */
export function validateSchedule(schedule: string, now = Date.now() / 1000): string | null {
	const text = schedule.trim();
	const lower = text.toLowerCase();

	try {
		if (!text) throw new Error('the schedule is empty');

		if (/^when\s+idle$/i.test(text)) return null;

		if (lower.startsWith('every ')) {
			if (duration(lower.slice(6)) < MIN_GAP_SECONDS) throw new Error(`a job may not run more often than every ${MIN_GAP_SECONDS / 60} minutes`);

			return null;
		}

		if (lower.startsWith('in ')) {
			if (duration(lower.slice(3)) < 1) throw new Error("'in' needs a length of time above zero");

			return null;
		}

		if (lower.startsWith('at ')) {
			const raw = text.slice(3).trim().replace('T', ' ');
			const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);

			if (!match) throw new Error("at needs a local date and time like 'at 2026-12-07 09:00'");

			const when = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] ?? 0)).getTime() / 1000;

			if (when <= now) throw new Error(`${raw} is in the past`);

			return null;
		}

		const spec = parseCron(text);
		const times = cronFires(spec, now, 6);

		if (times.some((t, i) => i > 0 && t - times[i - 1] < MIN_GAP_SECONDS)) throw new Error(`a job may not run more often than every ${MIN_GAP_SECONDS / 60} minutes`);

		return null;
	} catch (error) {
		return describeError(error);
	}
}

/** When a schedule next fires (epoch seconds), or null when it cannot be worked out. */
export function nextRunAt(schedule: string, now = Date.now() / 1000): number | null {
	const text = schedule.trim();
	const lower = text.toLowerCase();

	try {
		if (/^when\s+idle$/i.test(text)) return now;

		if (lower.startsWith('every ')) return now + duration(lower.slice(6));

		if (lower.startsWith('in ')) return now + duration(lower.slice(3));

		if (lower.startsWith('at ')) {
			const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(text.slice(3).trim().replace('T', ' '));

			return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5])).getTime() / 1000 : null;
		}

		return cronFires(parseCron(text), now, 1)[0] ?? null;
	} catch {
		return null;
	}
}

/** The line under the schedule preview: the next time, or for a when-idle job (which has no time) when it starts. */
export const nextRunLine = (schedule: string, format: (epochSeconds: number) => string, now = Date.now() / 1000): string | null => {
	if (/^when\s+idle$/i.test(schedule.trim())) return 'Starts when the model is idle';

	const next = nextRunAt(schedule, now);

	return next === null ? null : `Next run: ${format(next)}`;
};

/** The schedule in plain words, for the live preview under the picker. */
export const describeSchedule = (schedule: string): string => scheduleText(schedule);

/** The name the store would keep: the typed name, or the start of the prompt when it is empty. */
export const effectiveName = (name: string, prompt: string): string => (name.trim() || prompt.trim().split(/\s+/).join(' ').slice(0, 60)).slice(0, MAX_NAME);

export const draftOf = (job: EditJob): Draft => ({
	access: canonicalAccess(job.access),
	name: job.name,
	prompt: job.prompt,
	report: job.report ?? 'always',
	schedule: job.schedule
});

/** Only what changed, ready to send. A name emptied by the person is sent as '' (the store then derives it from the prompt). */
export function changedFields(job: EditJob, draft: Draft): Fields {
	const fields: Fields = {};

	if (effectiveName(draft.name, draft.prompt) !== job.name) fields.name = draft.name.trim();

	if (draft.prompt.trim() !== job.prompt) fields.prompt = draft.prompt.trim();

	if (draft.schedule.trim() !== job.schedule.trim()) fields.schedule = draft.schedule.trim();

	if (!sameAccess(draft.access, job.access)) fields.access = canonicalAccess(draft.access);

	if (draft.report !== (job.report ?? 'always')) fields.report = draft.report;

	return fields;
}

/**
 * Whether the store will void the approval: the same list as schedule.py `fingerprint` (name, prompt, schedule, access). Only the report setting changes without a new approval. The job is read in case the name is sent unchanged.
 */
export function needsReapproval(_job: EditJob, fields: Fields): boolean {
	return ['name', 'prompt', 'schedule', 'access'].some((key) => key in fields);
}

/** The kind of change: nothing, only a setting (no new approval), or something the person approves again. */
export function changeSummary(job: EditJob, fields: Fields): 'none' | 'settings' | 'approval' {
	if (Object.keys(fields).length === 0) return 'none';

	return needsReapproval(job, fields) ? 'approval' : 'settings';
}

/** True when the page address asks for the edit dialog (`#/scheduled/<id>?edit=1`, used by the card's menu). */
export const wantsEdit = (hash: string): boolean => new URLSearchParams(hash.split('?')[1] ?? '').get('edit') === '1';

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
