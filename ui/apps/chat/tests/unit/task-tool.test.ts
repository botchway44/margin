import { buildTaskToolDefinitions, formatTask, formatTaskReply, TASK_TOOLS, toTaskRequest, type TaskRow } from '#lib/utils/task-tool.ts';
import { describe, expect, it } from 'vitest';

const task: TaskRow = { created: 1, createdBy: 'assistant', details: 'in /work', id: 't-1a2b3c4d', job: null, log: [], note: '', status: 'todo', title: 'Proofread', updated: 1 };

describe('task tools', () => {
	it('defines every tool once', () => {
		expect(buildTaskToolDefinitions().map((d) => d.function.name).sort()).toEqual([...TASK_TOOLS].sort());
	});

	it('add needs a title; everything else needs an id; update needs a change', () => {
		expect(toTaskRequest('task_add', {})).toHaveProperty('error');
		expect(toTaskRequest('task_add', { details: ' d ', title: ' T ' })).toEqual({ body: { details: 'd', title: 'T' }, method: 'POST', path: '/api/tasks/create' });

		for (const tool of ['task_update', 'task_delete'] as const) expect(toTaskRequest(tool, {})).toHaveProperty('error');

		expect(toTaskRequest('task_update', { id: 't-1' })).toHaveProperty('error');
		expect(toTaskRequest('task_update', { id: 't-1', note: 'check totals', status: 'review' })).toEqual({ body: { id: 't-1', note: 'check totals', status: 'review' }, method: 'POST', path: '/api/tasks/update' });
		expect(toTaskRequest('task_list', {})).toEqual({ method: 'GET', path: '/api/tasks' });
	});

	it('never sends who: the tools always act as the assistant, so the store applies its limits', () => {
		for (const [tool, args] of [['task_add', { title: 'x', who: 'person' }], ['task_update', { id: 't-1', status: 'done', who: 'person' }], ['task_delete', { id: 't-1', who: 'person' }]] as const) {
			const built = toTaskRequest(tool, args);

			expect('error' in built ? '' : JSON.stringify(built.body)).not.toContain('who');
		}
	});

	it('tells the model that review is the person\'s to close, and lists only open tasks', () => {
		expect(formatTaskReply('task_update', { task: { ...task, note: 'check', status: 'review' } })).toContain('Only they can close it');
		expect(formatTaskReply('task_update', { task })).not.toContain('Only they');
		expect(formatTask({ ...task, note: 'check', status: 'review' })).toContain('WAITING FOR THE PERSON TO REVIEW');
		expect(formatTaskReply('task_list', { tasks: [{ ...task, status: 'done' }] })).toBe('The task list is empty.');
		expect(buildTaskToolDefinitions().find((d) => d.function.name === 'task_update')!.function.description).toContain('review');
	});
});
