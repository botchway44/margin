import { describe, expect, it } from 'vitest';
import type { UpdateItem } from '#lib/services/updates.service.ts';
import type { RunRow } from '#lib/utils/schedule-tool.ts';
import { isFailure, resolveUpdateTarget, sortUpdates, unreadCount } from '#lib/utils/updates-list.ts';

const update = (id: string, time: number, extra: Partial<UpdateItem> = {}): UpdateItem => ({ body: 'b', id, job: 'j-1', jobName: 'Job', kind: 'report', read: false, time, title: 't', urgent: false, ...extra });
const run = (started: number, extra: Partial<RunRow> = {}): RunRow => ({ answer: 'a', error: '', finished: started + 1, started, status: 'ok', trigger: 'schedule', ...extra });

describe('the Updates list', () => {
	it('sorts newest first without changing the input', () => {
		const input = [update('u-1', 10), update('u-3', 30), update('u-2', 20)];

		expect(sortUpdates(input).map((i) => i.id)).toEqual(['u-3', 'u-2', 'u-1']);
		expect(input.map((i) => i.id)).toEqual(['u-1', 'u-3', 'u-2']);
	});

	it('counts the unread ones', () => {
		expect(unreadCount([update('a', 1), update('b', 2, { read: true }), update('c', 3)])).toBe(2);
		expect(unreadCount([])).toBe(0);
	});

	it('marks only real failures as failures, never an urgent report', () => {
		expect(isFailure({ kind: 'problem' })).toBe(true);
		expect(isFailure({ kind: 'missed' })).toBe(true);
		expect(isFailure({ kind: 'alert' })).toBe(false);
		expect(isFailure({ kind: 'report' })).toBe(false);
	});
});

describe('which chat a row opens', () => {
	const runs = [run(100), run(300), run(200)];

	it('opens the run the update recorded', () => {
		expect(resolveUpdateTarget({ job: 'j-1', run: '200000' }, runs)).toEqual({ job: 'j-1', kind: 'run', run: '200000' });
	});

	it('falls back to the latest run for an older update without a run id', () => {
		expect(resolveUpdateTarget({ job: 'j-1', run: '' }, runs)).toEqual({ job: 'j-1', kind: 'run', run: '300000' });
		expect(resolveUpdateTarget({ job: 'j-1' }, runs)).toEqual({ job: 'j-1', kind: 'run', run: '300000' });
	});

	it('uses a run own id when the record has one', () => {
		expect(resolveUpdateTarget({ job: 'j-1', run: 'r-abc' }, [run(5, { id: 'r-abc' })])).toEqual({ job: 'j-1', kind: 'run', run: 'r-abc' });
	});

	it('opens the job page when the recorded run was pruned', () => {
		expect(resolveUpdateTarget({ job: 'j-1', run: '999' }, runs)).toEqual({ job: 'j-1', kind: 'job' });
	});

	it('opens the job page when an old update has no run and the job has none kept', () => {
		expect(resolveUpdateTarget({ job: 'j-1', run: '' }, [])).toEqual({ job: 'j-1', kind: 'job' });
	});

	it('does nothing for a job that is gone or is not a job', () => {
		expect(resolveUpdateTarget({ job: 'gone', run: '1' }, null)).toEqual({ kind: 'none' });
	});
});

describe('an update about a TASK (no scheduled job behind it)', () => {
	it('opens the task itself, not "nothing to open"', () => {
		expect(resolveUpdateTarget({ job: 'task', task: 't-ab12' }, null)).toEqual({ kind: 'task', task: 't-ab12' });
	});

	it('a scheduled job that still exists keeps opening its run, even when the update also names a task', () => {
		expect(resolveUpdateTarget({ job: 'j-1', run: '200000', task: 't-ab12' }, [run(200)])).toEqual({ job: 'j-1', kind: 'run', run: '200000' });
	});
});
