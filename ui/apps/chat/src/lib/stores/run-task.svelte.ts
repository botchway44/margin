/**
 * The task (if any) that the open run chat is about: a scheduled run handed it over, and it waits on the person. The chat
 * shows a card for it above the composer; a reply in the composer is the answer. One store so the card and the composer's
 * send read the same state.
 */
import { describeError } from '#lib/services/store-error.ts';
import { answerTask, listTasks, removeTask, setTask } from '#lib/services/tasks.service.ts';
import { taskBelongsToRun } from '#lib/utils/task-target.ts';
import type { TaskRow } from '#lib/utils/task-tool.ts';

class RunTaskStore {
	dismiss = () => this.act((t) => removeTask(t.id));
	done = () => this.act((t) => setTask(t.id, { status: 'done' }));
	error = $state('');

	/** For a task in review: the person chose that their next message goes back as the changes wanted. Off by default. */
	sendBackNext = $state(false);

	task = $state<TaskRow | null>(null);

	private key = '';

	/**
	 * A message was sent in this chat. Waiting for an answer: the message is the answer. In review: only when the person
	 * chose "Send my next message back as changes"; otherwise it is plain talking and the task is left alone.
	 */
	async answerFromReply(text: string): Promise<void> {
		const task = this.task;

		if (!task || !text.trim()) return;

		if (task.status === 'input') return void (await this.run(() => answerTask(task.id, text)));

		if (task.status === 'review' && this.sendBackNext) await this.run(() => setTask(task.id, { comment: text.trim(), status: 'todo' }));
	}
	async refresh(ref: { job: string; run: string } | { taskId: string } | undefined): Promise<void> {
		const key = !ref ? '' : 'taskId' in ref ? ref.taskId : `${ref.job}/${ref.run}`;

		if (this.key !== key) this.sendBackNext = false;

		this.key = key;

		if (!ref) {
			this.task = null;

			return;
		}

		try {
			const found = (await listTasks()).filter((t) => taskBelongsToRun(t, ref)).sort((a, b) => b.updated - a.updated)[0] ?? null;

			if (this.key === key) this.task = found;
		} catch {
			// the card keeps what it had
		}
	}

	private async act(work: (t: TaskRow) => Promise<unknown>): Promise<void> {
		const task = this.task;

		if (task) await this.run(() => work(task));
	}

	private async run(work: () => Promise<unknown>): Promise<void> {
		this.error = '';

		try {
			await work();
			this.task = null;
			this.sendBackNext = false;
		} catch (error) {
			this.error = describeError(error);
		}
	}
}

export const runTaskStore = new RunTaskStore();
