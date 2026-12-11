/**
 * The rules behind the Updates page, pure so they are tested without a screen: the order, the counts, and which
 * chat a row opens.
 */
import type { UpdateItem } from '#lib/services/updates.service.ts';
import { runKey } from './schedule-runs.ts';
import type { RunRow } from './schedule-tool.ts';

/** Newest first. */
export function sortUpdates(items: UpdateItem[]): UpdateItem[] {
	return [...items].sort((a, b) => b.time - a.time);
}

export const unreadCount = (items: UpdateItem[]): number => items.filter((item) => !item.read).length;

/** Only a failure is red: a run that did not work, or one that never ran. Everything else uses Margin's normal colors. */
export const isFailure = (item: Pick<UpdateItem, 'kind'>): boolean => item.kind === 'problem' || item.kind === 'missed' || item.kind === 'skipped';

/** What a click on a row does. */
export type UpdateTarget =
	| { kind: 'run'; job: string; run: string }
	/** The run cannot be found: open the job's page with a short note. */
	| { kind: 'job'; job: string }
	/** An update about a task (no scheduled job behind it): the task's own page. */
	| { kind: 'task'; task: string }
	/** Nothing to open: the job is gone and there is no task. */
	| { kind: 'none' };

/**
 * The run behind an update: the one the update recorded; for an older update that did not record it, the job's latest
 * run. `runs` are the job's kept runs (null: the job is gone or could not be read).
 */
export function resolveUpdateTarget(item: Pick<UpdateItem, 'job' | 'run' | 'task'>, runs: RunRow[] | null): UpdateTarget {
	if (runs === null) return item.task ? { kind: 'task', task: item.task } : { kind: 'none' };

	const keys = runs.map(runKey);

	if (item.run && keys.includes(item.run)) return { job: item.job, kind: 'run', run: item.run };

	if (!item.run && runs.length) return { job: item.job, kind: 'run', run: runKey([...runs].sort((a, b) => b.started - a.started)[0]) };

	return { job: item.job, kind: 'job' };
}
