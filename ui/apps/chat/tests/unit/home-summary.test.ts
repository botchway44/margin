import { describe, expect, it } from 'vitest';
import { chatsSummary, filesSummary, jobsSummary, listSummary, runningHint, statusHint } from '#lib/utils/home-summary.ts';

const rel = (epoch: number | null | undefined) => (epoch ? 'in 90 min' : 'never');

describe('jobsSummary: what a closed "Scheduled tasks" section says', () => {
	it('counts active ones and names the next run', () => {
		expect(jobsSummary([{ approved: true, enabled: true, nextRun: 5, running: false }], rel)).toBe('1 active, next in 90 min');
	});

	it('says what needs a look first, in plain words', () => {
		expect(jobsSummary([{ approved: false, enabled: true, nextRun: null, running: false }, { approved: true, enabled: true, nextRun: 5, running: true }], rel)).toBe('1 running, 1 needs your approval');
	});

	it('handles none, paused and failed', () => {
		expect(jobsSummary([], rel)).toBe('None yet');
		expect(jobsSummary([{ approved: true, enabled: false, nextRun: null, running: false }], rel)).toBe('1 paused');
		expect(jobsSummary([{ approved: true, enabled: true, nextRun: null, pausedByFailure: true, running: false }], rel)).toBe('1 failed 3 times');
	});
});

describe('listSummary, filesSummary, chatsSummary', () => {
	it('says how much work is waiting', () => {
		expect(listSummary([])).toBe('Nothing on the list');
		expect(listSummary([{ status: 'doing' }, { status: 'todo' }, { status: 'todo' }])).toBe('1 in progress, 2 to do');
	});

	it('says how many files and which is newest', () => {
		expect(filesSummary([])).toBe('Nothing yet');
		expect(filesSummary([{ modified: 1, name: 'a.md' }, { modified: 9, name: 'b.csv' }])).toBe('2 files, newest b.csv');
	});

	it('names the latest chat', () => {
		expect(chatsSummary([], rel)).toBe('No chats yet');
		expect(chatsSummary([{ lastModified: 5000, name: 'Plan the trip' }], rel)).toBe('Latest: Plan the trip, in 90 min');
	});
});

describe('statusHint: what a status says to someone who hovers it', () => {
	it('explains each state in words and, when down, why and what to do', () => {
		expect(statusHint('Running now')).toMatch(/running/i);
		expect(statusHint('Needs your approval')).toMatch(/approve/i);
		expect(statusHint('Failed 3 times')).toMatch(/paused|stopped/i);
		expect(statusHint('Something new')).toBe('Something new');
	});
});

describe('runningHint: the tooltip on a running part', () => {
	const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi).getTime() / 1000;
	const now = new Date(2026, 11, 8, 15, 30);

	it('says "Running since 12:04" for a start today', () => {
		expect(runningHint(at(2026, 12, 8, 12, 4), now)).toBe('Running since 12:04.');
		expect(runningHint(at(2026, 12, 8, 9, 5), now)).toBe('Running since 09:05.');
	});

	it('names the day for an older start', () => {
		expect(runningHint(at(2026, 12, 6, 8, 0), now)).toBe('Running since Dec 6, 08:00.');
	});

	it('says plain "Running" when the start time is not known', () => {
		expect(runningHint(undefined, now)).toBe('Running.');
	});
});
