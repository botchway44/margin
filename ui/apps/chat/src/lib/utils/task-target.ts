/**
 * Where a click on a task goes, pure so it is tested without a screen. A task a scheduled run made opens the chat of
 * that run (the same chat the Updates page opens); a task with only a job opens that job's latest run; a task with
 * neither opens its own chat when it waits on the person, else its own page (/tasks/<id>). Nothing opens inside a list.
 */
import { runKey } from './schedule-runs.ts';
import type { RunRow } from './schedule-tool.ts';
import type { TaskRow } from './task-tool.ts';

export type TaskTarget = { kind: 'run'; job: string; run: string } | { kind: 'chat'; id: string } | { kind: 'page'; id: string };

/** `runs` are the job's kept runs, only needed (and only asked for) when the task knows its job but not its run. */
export function resolveTaskTarget(task: Pick<TaskRow, 'id' | 'fromJob' | 'fromRun'> & { status?: TaskRow['status'] }, runs: RunRow[] | null): TaskTarget {
	// a task that waits on the person (input or review) and has no run opens as its own chat, which already holds the task's context: questions and the answer both go there, never a lone text box
	const own: TaskTarget = task.status === 'input' || task.status === 'review' ? { id: task.id, kind: 'chat' } : { id: task.id, kind: 'page' };

	if (!task.fromJob) return own;

	if (task.fromRun) return { job: task.fromJob, kind: 'run', run: task.fromRun };

	const latest = [...(runs ?? [])].sort((a, b) => b.started - a.started)[0];

	return latest ? { job: task.fromJob, kind: 'run', run: runKey(latest) } : own;
}

/** Whether a task (waiting on the person) belongs to the run chat that is open: that chat shows its card. */
export function taskBelongsToRun(task: Pick<TaskRow, 'id' | 'fromJob' | 'fromRun' | 'status'>, ref: { job: string; run: string } | { taskId: string }): boolean {
	if (task.status !== 'input' && task.status !== 'review') return false;

	if ('taskId' in ref) return task.id === ref.taskId;

	return task.fromJob === ref.job && (!task.fromRun || task.fromRun === ref.run);
}
