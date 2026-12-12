import {
	changeSummary,
	changedFields,
	draftOf,
	needsReapproval,
	nextRunAt,
	nextRunLine,
	pickerToSchedule,
	scheduleToPicker,
	validateSchedule,
	type EditJob
} from '#lib/utils/schedule-edit.ts';
import { describe, expect, it } from 'vitest';

const job: EditJob = {
	access: [{ connector: 'web' }, { connector: 'notes', accounts: ['work'] }],
	name: 'Morning inbox',
	prompt: 'Read my mail.',
	report: 'always',
	schedule: '52 8 * * *'
};

describe('picker to schedule', () => {
	it('maps each preset to the text the store accepts', () => {
		const base = { cron: '', day: 1, n: 30, time: '09:05' };

		expect(pickerToSchedule({ ...base, kind: 'minutes' })).toBe('every 30m');
		expect(pickerToSchedule({ ...base, kind: 'hours', n: 2 })).toBe('every 2h');
		expect(pickerToSchedule({ ...base, kind: 'daily' })).toBe('5 9 * * *');
		expect(pickerToSchedule({ ...base, kind: 'weekdays' })).toBe('5 9 * * 1-5');
		expect(pickerToSchedule({ ...base, kind: 'weekly', day: 0 })).toBe('5 9 * * 0');
		expect(pickerToSchedule({ ...base, cron: '  0 7 1 * *  ', kind: 'custom' })).toBe('0 7 1 * *');
	});

	it('round-trips every preset shape', () => {
		for (const text of ['every 30m', 'every 2h', '5 9 * * *', '5 9 * * 1-5', '5 9 * * 0', '30 18 * * 6']) {
			expect(pickerToSchedule(scheduleToPicker(text))).toBe(text);
		}
	});

	it('reads a schedule it cannot show as a preset as custom, keeping the text', () => {
		const picker = scheduleToPicker('52 8,18 * * *');

		expect(picker.kind).toBe('custom');
		expect(picker.cron).toBe('52 8,18 * * *');
		expect(scheduleToPicker('at 2030-01-01 09:00:00').kind).toBe('custom');
	});

	it('picks the right preset kind', () => {
		expect(scheduleToPicker('every 3h').kind).toBe('hours');
		expect(scheduleToPicker('every 15m')).toMatchObject({ kind: 'minutes', n: 15 });
		expect(scheduleToPicker('0 7 * * 1-5')).toMatchObject({ kind: 'weekdays', time: '07:00' });
	});
});

describe('validateSchedule', () => {
	it('uses the store rules', () => {
		expect(validateSchedule('every 4m')).toMatch(/more often than every 5 minutes/);
		expect(validateSchedule('every 5m')).toBeNull();
		expect(validateSchedule('')).toMatch(/empty/);
		expect(validateSchedule('0 9 * *')).toMatch(/five fields/);
		expect(validateSchedule('61 9 * * *')).toMatch(/minute/);
		expect(validateSchedule('0 9 * * 1-5')).toBeNull();
		expect(validateSchedule('*/2 * * * *')).toMatch(/more often than every 5 minutes/);
		expect(validateSchedule('every soon')).toMatch(/length of time/);
	});
});

describe('nextRunAt', () => {
	const now = new Date(2026, 0, 5, 10, 0, 0).getTime() / 1000; // a Monday

	it('finds the next time a cron fires', () => {
		expect(nextRunAt('30 10 * * *', now)).toBe(new Date(2026, 0, 5, 10, 30).getTime() / 1000);
		expect(nextRunAt('0 9 * * 1-5', now)).toBe(new Date(2026, 0, 6, 9, 0).getTime() / 1000);
		expect(nextRunAt('0 9 * * 0', now)).toBe(new Date(2026, 0, 11, 9, 0).getTime() / 1000);
	});

	it('adds the gap for every N', () => {
		expect(nextRunAt('every 2h', now)).toBe(now + 7200);
	});

	it('is null for what it cannot judge', () => {
		expect(nextRunAt('nonsense', now)).toBeNull();
	});
});

describe('changedFields', () => {
	it('sends nothing when nothing changed', () => {
		expect(changedFields(job, draftOf(job))).toEqual({});
	});

	it('sends only what changed', () => {
		expect(changedFields(job, { ...draftOf(job), prompt: 'Read my mail twice.' })).toEqual({ prompt: 'Read my mail twice.' });
		expect(changedFields(job, { ...draftOf(job), report: 'never' })).toEqual({ report: 'never' });
		expect(changedFields(job, { ...draftOf(job), schedule: 'every 2h' })).toEqual({ schedule: 'every 2h' });
		expect(changedFields(job, { ...draftOf(job), access: [...draftOf(job).access, { connector: 'sandbox' }] })).toEqual({ access: [{ connector: 'notes', accounts: ['work'] }, { connector: 'sandbox' }, { connector: 'web' }] });
	});

	it('treats whitespace and account order or case as no change', () => {
		expect(changedFields(job, { ...draftOf(job), prompt: '  Read my mail.  ', access: [{ connector: 'notes', accounts: ['WORK'] }, { connector: 'web' }] })).toEqual({});
	});

	it('an emptied name falls back to the start of the prompt, as the store does', () => {
		expect(changedFields(job, { ...draftOf(job), name: '  ' })).toEqual({ name: '' });
		expect(needsReapproval(job, { name: '' })).toBe(true);
	});
});

describe('needsReapproval (mirrors the store fingerprint)', () => {
	it('is yes for prompt, schedule, accounts, signed-in and name', () => {
		for (const fields of [{ prompt: 'x' }, { schedule: 'every 1h' }, { access: [] }, { name: 'New name' }]) {
			expect(needsReapproval(job, fields)).toBe(true);
		}
	});

	it('is no for the report setting alone, or nothing', () => {
		expect(needsReapproval(job, { report: 'never' })).toBe(false);
		expect(needsReapproval(job, {})).toBe(false);
	});

	it('changeSummary tells which kind of change it is', () => {
		expect(changeSummary(job, {})).toBe('none');
		expect(changeSummary(job, { report: 'never' })).toBe('settings');
		expect(changeSummary(job, { prompt: 'x', report: 'never' })).toBe('approval');
	});
});

describe('when idle', () => {
	it('round-trips through the picker and is a valid schedule', () => {
		expect(scheduleToPicker('when idle').kind).toBe('idle');
		expect(pickerToSchedule({ ...scheduleToPicker('when idle') })).toBe('when idle');
		expect(validateSchedule('when idle')).toBeNull();
		expect(validateSchedule('When  Idle')).toBeNull();
		expect(validateSchedule('when idle now')).not.toBeNull();
		expect(nextRunAt('when idle', 1000)).toBe(1000);
	});
});

describe('nextRunLine', () => {
	it('says when a when-idle job starts, never a time', () => {
		expect(nextRunLine('when idle', () => 'T', 1000)).toBe('Starts when the model is idle');
		expect(nextRunLine('every 1h', () => 'T', 1000)).toBe('Next run: T');
		expect(nextRunLine('nonsense', () => 'T', 1000)).toBeNull();
	});
});
