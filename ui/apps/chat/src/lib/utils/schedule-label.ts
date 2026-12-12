const MACRO_CRON: Record<string, string> = {
	'@annually': '0 0 1 1 *',
	'@daily': '0 0 * * *',
	'@hourly': '0 * * * *',
	'@midnight': '0 0 * * *',
	'@monthly': '0 0 1 * *',
	'@weekly': '0 0 * * 0',
	'@yearly': '0 0 1 1 *'
};
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const UNIT_WORDS: Record<string, string> = { d: 'day', h: 'hour', m: 'minute', s: 'second' };

/** The values one cron field stands for (lists, ranges, steps, names), or null when it is not understood. */
function cronValues(text: string, low: number, high: number, names: string[], base: number): number[] | null {
	const values = new Set<number>();

	for (const part of text.toLowerCase().split(',')) {
		const [body, stepText, extra] = part.split('/');
		const step = stepText === undefined ? 1 : Number(stepText);
		const one = (token: string) => {
			const named = names.indexOf(token.slice(0, 3));

			return named >= 0 && /^[a-z]/.test(token) ? named + base : /^\d+$/.test(token) ? Number(token) : NaN;
		};
		let first: number;
		let last: number;

		if (extra !== undefined || !Number.isInteger(step) || step < 1) return null;

		if (body === '*') [first, last] = [low, high];
		else if (body.includes('-')) {
			const [a, b] = body.split('-');

			[first, last] = [one(a), one(b)];
		} else {
			first = one(body);
			last = stepText === undefined ? first : high;
		}

		if (!(first >= low && last <= high && first <= last)) return null;

		for (let v = first; v <= last; v += step) values.add(v);
	}

	return [...values].sort((a, b) => a - b);
}

function clock(hour: number, minute: number): string {
	return `${String(hour % 12 || 12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

function listWords(items: string[]): string {
	return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Consecutive numbers as "Monday to Friday", others as a list. */
function dayWords(days: number[]): string {
	if (days.length === 5 && days.join() === '1,2,3,4,5') return 'weekdays';

	if (days.length === 2 && days.join() === '0,6') return 'weekends';

	return listWords(days.map((d) => DAY_NAMES[d]));
}

function cronText(expression: string): string | null {
	const fields = (MACRO_CRON[expression.trim().toLowerCase()] ?? expression).trim().split(/\s+/);

	if (fields.length !== 5) return null;

	const minutes = cronValues(fields[0], 0, 59, [], 0);
	const hours = cronValues(fields[1], 0, 23, [], 0);
	const dom = cronValues(fields[2], 1, 31, [], 1);
	const months = cronValues(fields[3], 1, 12, MONTH_NAMES.map((m) => m.slice(0, 3).toLowerCase()), 1);
	const dowRaw = cronValues(fields[4], 0, 7, DAY_NAMES.map((d) => d.slice(0, 3).toLowerCase()), 0);

	if (!minutes || !hours || !dom || !months || !dowRaw) return null;

	const dow = [...new Set(dowRaw.map((d) => d % 7))].sort((a, b) => a - b);
	const everyHour = hours.length === 24;
	const everyMinute = minutes.length === 60;
	const step = /^\*\/(\d+)$/.exec(fields[1]);
	const span = /^(\d{1,2})-(\d{1,2})$/.exec(fields[1]);
	let time: string;
	let interval = false;

	if (minutes.length === 1 && step && hours.length > 1) {
		time = `Every ${step[1]} hours${minutes[0] === 0 ? '' : `, at ${minutes[0]} past`}`;
		interval = true;
	} else if (minutes.length === 1 && span && minutes[0] === 0 && hours.length > 6) {
		time = `Every hour from ${clock(hours[0], 0)} to ${clock(hours[hours.length - 1], 0)}`;
		interval = true;
	} else if (everyHour && everyMinute) time = 'Every minute';
	else if (everyHour && fields[0].startsWith('*/')) time = `Every ${fields[0].slice(2)} minutes`;
	else if (everyHour && minutes.length === 1) time = minutes[0] === 0 ? 'Every hour' : `Every hour at ${minutes[0]} past`;
	else if (hours.length * minutes.length <= 6) time = `At ${listWords(hours.flatMap((h) => minutes.map((m) => clock(h, m))))}`;
	else return null;

	const parts = [time];
	const dayAny = dom.length === 31;
	const weekdayAny = dow.length === 7;

	if (!dayAny && !weekdayAny) parts.push(`on day ${listWords(dom.map(String))} of the month or on ${dayWords(dow)}`);
	else if (!dayAny) parts.push(`on day ${listWords(dom.map(String))} of the month`);
	else if (!weekdayAny) parts.push(`on ${dayWords(dow)}`);

	if (months.length < 12) parts.push(`in ${listWords(months.map((m) => MONTH_NAMES[m - 1]))}`);
	else if (dayAny && weekdayAny && !everyHour && !interval) parts[parts.length - 1] += ', every day';

	return parts.join(' ');
}

/** A job's schedule text in words: "At 08:52 AM and 06:52 PM, every day". Unknown text comes back as it was. */
export function scheduleText(schedule: string): string {
	const text = schedule.trim();

	if (/^when\s+idle$/i.test(text)) return 'Once a day, when the model is idle';

	const every = /^every\s+(\d+)\s*([smhd])[a-z]*$/i.exec(text);

	if (every) {
		const unit = UNIT_WORDS[every[2].toLowerCase()];

		return every[1] === '1' ? `Every ${unit}` : `Every ${every[1]} ${unit}s`;
	}

	const soon = /^in\s+(\d+)\s*([smhd])[a-z]*$/i.exec(text);

	if (soon) return `Once, in ${soon[1]} ${UNIT_WORDS[soon[2].toLowerCase()]}${soon[1] === '1' ? '' : 's'}`;

	const at = /^at\s+(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/i.exec(text);

	if (at) return `Once, on ${MONTH_NAMES[Number(at[2]) - 1]} ${Number(at[3])}, ${at[1]} at ${clock(Number(at[4]), Number(at[5]))}`;

	return cronText(text) ?? text;
}

/** What a job card says about the job's state, in order: paused, waiting for approval, running, next run. */
export function jobStatusText(
	job: { approved: boolean; enabled: boolean; running?: boolean; pausedByFailure?: boolean; nextRun: number | null; schedule?: string },
	format: (epochSeconds: number | null | undefined) => string,
	now = Date.now() / 1000
): string {
	if (job.running) return 'Running';

	if (!job.approved) return 'Waiting for your approval';

	if (job.pausedByFailure) return 'Paused after repeated failures. Turn it back on to try again.';

	if (!job.enabled) return 'Paused';

	if (job.nextRun && job.schedule && /^when\s+idle$/i.test(job.schedule.trim()))
		return job.nextRun <= now ? 'Next run when the model is idle' : `Next run after ${format(job.nextRun)}, when the model is idle`;

	return job.nextRun ? `Next run ${format(job.nextRun)}` : 'Finished';
}

const DESCRIPTION_CAP = 140;

/**
 * One plain line about what a job does, for cards: the job's instructions without markdown or list markers, cut at the end of
 * the first sentence, and never longer than about 140 characters. The full text lives on the job page only.
 */
export function jobDescription(prompt: string): string {
	const plain = prompt
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^\s{0,3}#{1,6}\s+/gm, '')
		.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
		.replace(/[*_`~>]+/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	const sentence = plain.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? plain;

	if (sentence.length <= DESCRIPTION_CAP) return sentence;

	return `${sentence.slice(0, DESCRIPTION_CAP).replace(/\s+\S*$/, '').replace(/[,;:\s]+$/, '')}…`;
}

/** True when instructions are long enough to be collapsed to about six lines (more than six lines, or more than 400 characters). */
export function needsCollapse(text: string): boolean {
	return text.length > 400 || text.split('\n').length > 6;
}
