/** Opens an update: the chat of the run that made it, else its job's page. Shared by the Updates page and Home. */
import { RouterService } from './router.service.ts';
import { allJobRuns, getJob, openRunChat } from './schedule.service.ts';
import type { UpdateItem } from './updates.service.ts';
import { ROUTES } from '#lib/constants/index.ts';
import { goto } from '#lib/utils/navigation.ts';
import { resolveUpdateTarget } from '#lib/utils/updates-list.ts';
import { resolve } from '$app/paths';

/** Returns a short note to show when there is nothing to open, else null. Throws when the store cannot be reached. */
export async function openUpdateTarget(item: Pick<UpdateItem, 'job' | 'run' | 'task'>, options: { replace?: boolean } = {}): Promise<string | null> {
	const job = await getJob(item.job);
	const target = resolveUpdateTarget(item, job ? await allJobRuns(item.job) : null);

	if (target.kind === 'run') {
		await goto(RouterService.chat(await openRunChat(target.job, target.run)), options);
	} else if (target.kind === 'task') {
		await goto(resolve(ROUTES.TASK, { id: target.task }), options);
	} else if (target.kind === 'job') {
		await goto(`${resolve(ROUTES.SCHEDULED)}/${target.job}?from=updates`, options);
	} else {
		return 'The task that made this update is gone, so there is nothing to open.';
	}

	return null;
}
