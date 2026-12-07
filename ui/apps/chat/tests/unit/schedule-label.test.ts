import { signedInMark } from '#lib/utils/schedule-label.ts';
import { describe, expect, it } from 'vitest';

describe('signedInMark', () => {
	it('marks a job that uses the signed-in browser', () => {
		expect(signedInMark({ signedIn: true })).toBe(' · signed-in browser');
	});

	it('marks nothing for a job that does not, or an older job without the field', () => {
		expect(signedInMark({ signedIn: false })).toBe('');
		expect(signedInMark({})).toBe('');
	});
});

import { jobStatusText, scheduleText } from '#lib/utils/schedule-label.ts';

describe('scheduleText', () => {
	it('words a twice-a-day cron', () => {
		expect(scheduleText('52 8,18 * * *')).toBe('At 08:52 AM and 06:52 PM, every day');
	});

	it('words weekdays, single days and months', () => {
		expect(scheduleText('0 9 * * 1-5')).toBe('At 09:00 AM on weekdays');
		expect(scheduleText('30 14 * * mon')).toBe('At 02:30 PM on Monday');
		expect(scheduleText('0 0 1 * *')).toBe('At 12:00 AM on day 1 of the month');
		expect(scheduleText('0 9 * jan,feb *')).toBe('At 09:00 AM in January and February');
	});

	it('words macros, intervals and one-time schedules', () => {
		expect(scheduleText('@hourly')).toBe('Every hour');
		expect(scheduleText('*/30 * * * *')).toBe('Every 30 minutes');
		expect(scheduleText('every 2h')).toBe('Every 2 hours');
		expect(scheduleText('every 1d')).toBe('Every day');
		expect(scheduleText('in 30m')).toBe('Once, in 30 minutes');
		expect(scheduleText('at 2026-12-07 09:00')).toBe('Once, on December 7, 2026 at 09:00 AM');
	});

	it('gives back text it does not understand', () => {
		expect(scheduleText('whenever')).toBe('whenever');
		expect(scheduleText('99 * * * *')).toBe('99 * * * *');
	});
});

describe('jobStatusText', () => {
	const format = () => 'tomorrow';
	const base = { approved: true, enabled: true, nextRun: 5 };

	it('puts running first, then approval, failure pause, pause, next run', () => {
		expect(jobStatusText({ ...base, running: true, approved: false }, format)).toBe('Running');
		expect(jobStatusText({ ...base, approved: false }, format)).toBe('Waiting for your approval');
		expect(jobStatusText({ ...base, pausedByFailure: true, enabled: false }, format)).toBe('Paused after repeated failures');
		expect(jobStatusText({ ...base, enabled: false }, format)).toBe('Paused');
		expect(jobStatusText(base, format)).toBe('Next run tomorrow');
		expect(jobStatusText({ ...base, nextRun: null }, format)).toBe('Finished');
	});
});

describe('needsCollapse', () => {
	it('keeps short instructions open and collapses long ones', async () => {
		const { needsCollapse } = await import('#lib/utils/schedule-label.ts');

		expect(needsCollapse('Check the mail.')).toBe(false);
		expect(needsCollapse('a\nb\nc\nd\ne\nf')).toBe(false);
		expect(needsCollapse('a\nb\nc\nd\ne\nf\ng')).toBe(true);
		expect(needsCollapse('x'.repeat(401))).toBe(true);
	});
});
