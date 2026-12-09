import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskRow } from '#lib/utils/task-tool.ts';

const answerTask = vi.fn(async (_id: string, _text: string) => ({}));
const setTask = vi.fn(async (_id: string, _change: { status?: string; comment?: string }) => ({}));
const removeTask = vi.fn(async (_id: string) => ({}));
let rows: TaskRow[] = [];

vi.mock('#lib/services/tasks.service.ts', () => ({ answerTask, listTasks: async () => rows, removeTask, setTask }));

const { runTaskStore } = await import('#lib/stores/run-task.svelte.ts');

const row = (status: TaskRow['status']): TaskRow => ({ created: 1, createdBy: 'assistant', details: '', fromJob: null, fromRun: null, id: 't-1', job: null, log: [], note: 'Which address?', source: '', status, title: 'Invoice', updated: 2 }) as TaskRow;

async function load(status: TaskRow['status']) {
	rows = [row(status)];
	await runTaskStore.refresh({ taskId: 't-1' });
}

describe('a message sent in a task chat', () => {
	beforeEach(() => {
		answerTask.mockClear();
		setTask.mockClear();
		runTaskStore.sendBackNext = false;
	});

	it('answers a task that needs input', async () => {
		await load('input');
		await runTaskStore.answerFromReply('billing@example.com');

		expect(answerTask).toHaveBeenCalledWith('t-1', 'billing@example.com');
		expect(runTaskStore.task).toBeNull();
	});

	it('does nothing for an empty message', async () => {
		await load('input');
		await runTaskStore.answerFromReply('   ');

		expect(answerTask).not.toHaveBeenCalled();
	});

	it('in review, a plain message is only talking: the task is left alone', async () => {
		await load('review');
		await runTaskStore.answerFromReply('why did you pick that?');

		expect(setTask).not.toHaveBeenCalled();
		expect(answerTask).not.toHaveBeenCalled();
		expect(runTaskStore.task?.status).toBe('review');
	});

	it('in review, after "send my next message back", the message goes back as changes once', async () => {
		await load('review');
		runTaskStore.sendBackNext = true;
		await runTaskStore.answerFromReply(' please add the names ');

		expect(setTask).toHaveBeenCalledWith('t-1', { comment: 'please add the names', status: 'todo' });
		expect(runTaskStore.sendBackNext).toBe(false);
	});

	it('the send-back choice does not carry over to another chat', async () => {
		await load('review');
		runTaskStore.sendBackNext = true;
		await runTaskStore.refresh({ taskId: 't-2' });

		expect(runTaskStore.sendBackNext).toBe(false);
	});
});
