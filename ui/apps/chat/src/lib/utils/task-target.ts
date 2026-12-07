/**
 * Where a click on a task goes, pure so it is tested without a screen. A task a scheduled run made opens the chat of
 * that run (the same chat the Updates page opens); a task with only a job opens that job's latest run; a task with
 * neither opens its own page (/tasks/<id>), which holds the full text and the buttons. Nothing opens inside a list.
 */
import { runKey } from './schedule-runs.ts';
import type { RunRow } from './schedule-tool.ts';
import type { TaskRow } from './task-tool.ts';

export type TaskTarget = { kind: 'run'; job: string; run: string } | { kind: 'page'; id: string };

/** `runs` are the job's kept runs, only needed (and only asked for) when the task knows its job but not its run. */
export function resolveTaskTarget(task: Pick<TaskRow, 'id' | 'fromJob' | 'fromRun'>, runs: RunRow[] | null): TaskTarget {
	if (!task.fromJob) return { id: task.id, kind: 'page' };

	if (task.fromRun) return { job: task.fromJob, kind: 'run', run: task.fromRun };

	const latest = [...(runs ?? [])].sort((a, b) => b.started - a.started)[0];

	return latest ? { job: task.fromJob, kind: 'run', run: runKey(latest) } : { id: task.id, kind: 'page' };
}

/** Whether a task (waiting on the person) belongs to the run chat that is open: that chat shows its card. */
export function taskBelongsToRun(task: Pick<TaskRow, 'fromJob' | 'fromRun' | 'status'>, ref: { job: string; run: string }): boolean {
	if (task.status !== 'input' && task.status !== 'review') return false;

	return task.fromJob === ref.job && (!task.fromRun || task.fromRun === ref.run);
}
