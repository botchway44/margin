/**
 * Opens a task: the chat of the run that made it, the task's own chat (when it needs the person's input), or its own page.
 * Never an expander in a list. When a chat cannot be opened the person is NOT bounced silently: the task's page opens with
 * the reason on top and a link to the job's page.
 */
import { RouterService } from './router.service.ts';
import { allJobRuns, openRunChat } from './schedule.service.ts';
import { describeError } from './store-error';
import { openTaskChat } from './tasks.service.ts';
import { ROUTES } from '#lib/constants/index.ts';
import { goto } from '#lib/utils/navigation.ts';
import { resolveTaskTarget } from '#lib/utils/task-target.ts';
import type { TaskRow } from '#lib/utils/task-tool.ts';
import { resolve } from '$app/paths';

export const taskPage = (id: string) => resolve(ROUTES.TASK, { id });

export async function openTask(task: Pick<TaskRow, 'id' | 'fromJob' | 'fromRun' | 'status'>): Promise<void> {
	try {
		const runs = task.fromJob && !task.fromRun ? await allJobRuns(task.fromJob) : null;
		const target = resolveTaskTarget(task, runs);

		if (target.kind === 'run') return void (await goto(RouterService.chat(await openRunChat(target.job, target.run))));

		if (target.kind === 'chat') return void (await goto(RouterService.chat(await openTaskChat(target.id))));
	} catch (error) {
		const reason = describeError(error);

		return void (await goto(`${taskPage(task.id)}?error=${encodeURIComponent(reason)}`));
	}

	await goto(taskPage(task.id));
}
