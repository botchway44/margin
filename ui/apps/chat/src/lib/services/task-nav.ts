/** Opens a task: the chat of the run that made it, or the task's own page. Never an expander in a list. */
import { ROUTES } from '#lib/constants/index.ts';
import { RouterService } from './router.service.ts';
import { allJobRuns, openRunChat } from './schedule.service.ts';
import type { TaskRow } from '#lib/utils/task-tool.ts';
import { goto } from '#lib/utils/navigation.ts';
import { resolveTaskTarget } from '#lib/utils/task-target.ts';
import { resolve } from '$app/paths';

export const taskPage = (id: string) => resolve(ROUTES.TASK, { id });

export async function openTask(task: Pick<TaskRow, 'id' | 'fromJob' | 'fromRun'>): Promise<void> {
	try {
		const runs = task.fromJob && !task.fromRun ? await allJobRuns(task.fromJob) : null;
		const target = resolveTaskTarget(task, runs);

		if (target.kind === 'run') return void (await goto(RouterService.chat(await openRunChat(target.job, target.run))));
	} catch {
		// the run is gone or the store did not answer: the task's own page still has everything
	}

	await goto(taskPage(task.id));
}
