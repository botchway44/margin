import type { RunRow } from '#lib/utils/schedule-tool.ts';
import { resolveTaskTarget, taskBelongsToRun } from '#lib/utils/task-target.ts';
import { describe, expect, it } from 'vitest';

const run = (started: number, extra: Partial<RunRow> = {}): RunRow => ({ answer: 'a', error: '', finished: started + 1, started, status: 'ok', trigger: 'schedule', ...extra });

describe('where a task row opens', () => {
	it('a task with its run opens that run chat', () => {
		expect(resolveTaskTarget({ fromJob: 'j-1', fromRun: 'r-9', id: 't-1' }, null)).toEqual({ job: 'j-1', kind: 'run', run: 'r-9' });
	});

	it('a task with only its job opens the latest run of the job', () => {
		const target = resolveTaskTarget({ fromJob: 'j-1', fromRun: null, id: 't-1' }, [run(10, { id: 'old' }), run(30, { id: 'new' }), run(20, { id: 'mid' })]);

		expect(target).toEqual({ job: 'j-1', kind: 'run', run: 'new' });
	});

	it('a task whose job has no runs left opens its own page', () => {
		expect(resolveTaskTarget({ fromJob: 'j-1', id: 't-1' }, [])).toEqual({ id: 't-1', kind: 'page' });
		expect(resolveTaskTarget({ fromJob: 'j-1', id: 't-1' }, null)).toEqual({ id: 't-1', kind: 'page' });
	});

	it('a task with neither (older, or made in a chat) opens /tasks/<id>', () => {
		expect(resolveTaskTarget({ id: 't-1' }, null)).toEqual({ id: 't-1', kind: 'page' });
		expect(resolveTaskTarget({ fromJob: null, fromRun: null, id: 't-2' }, [run(1)])).toEqual({ id: 't-2', kind: 'page' });
	});
});

describe('a task that needs input and has no run', () => {
	it('opens as its own chat (input or review, so the person can go back and forth); any other runless task opens its page', () => {
		expect(resolveTaskTarget({ id: 't-1', status: 'input' }, null)).toEqual({ id: 't-1', kind: 'chat' });
		expect(resolveTaskTarget({ fromJob: 'j-1', id: 't-1', status: 'input' }, [])).toEqual({ id: 't-1', kind: 'chat' });
		expect(resolveTaskTarget({ id: 't-1', status: 'review' }, null)).toEqual({ id: 't-1', kind: 'chat' });
		expect(resolveTaskTarget({ id: 't-1', status: 'todo' }, null)).toEqual({ id: 't-1', kind: 'page' });
		expect(resolveTaskTarget({ fromJob: 'j-1', fromRun: 'r-9', id: 't-1', status: 'input' }, null)).toEqual({ job: 'j-1', kind: 'run', run: 'r-9' });
	});

	it("its card shows in the task's own chat only", () => {
		expect(taskBelongsToRun({ id: 't-1', status: 'input' }, { taskId: 't-1' })).toBe(true);
		expect(taskBelongsToRun({ id: 't-2', status: 'input' }, { taskId: 't-1' })).toBe(false);
	});
});

describe('which run chat shows a task card', () => {
	const ref = { job: 'j-1', run: 'r-9' };

	it('only a task waiting on the person, from this job and run', () => {
		expect(taskBelongsToRun({ fromJob: 'j-1', fromRun: 'r-9', id: 't-1', status: 'input' }, ref)).toBe(true);
		expect(taskBelongsToRun({ fromJob: 'j-1', fromRun: 'r-9', id: 't-1', status: 'review' }, ref)).toBe(true);
		expect(taskBelongsToRun({ fromJob: 'j-1', fromRun: 'r-9', id: 't-1', status: 'todo' }, ref)).toBe(false);
		expect(taskBelongsToRun({ fromJob: 'j-1', fromRun: 'r-1', id: 't-1', status: 'input' }, ref)).toBe(false);
		expect(taskBelongsToRun({ fromJob: 'j-2', fromRun: 'r-9', id: 't-1', status: 'input' }, ref)).toBe(false);
		expect(taskBelongsToRun({ fromJob: null, fromRun: null, id: 't-1', status: 'input' }, ref)).toBe(false);
	});
});
