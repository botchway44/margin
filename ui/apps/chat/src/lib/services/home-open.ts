import { markTopicSeen } from '#lib/services/catchup.service.ts';
import { RouterService } from '#lib/services/router.service.ts';
import { openRunChat } from '#lib/services/schedule.service.ts';
import { describeError } from '#lib/services/store-error.ts';
import { openTask } from '#lib/services/task-nav.ts';
import { listTasks } from '#lib/services/tasks.service.ts';
import { openUpdateTarget } from '#lib/services/update-nav.ts';
import { markUpdatesRead, type UpdateItem } from '#lib/services/updates.service.ts';
import { updatesStore } from '#lib/stores/updates.svelte.ts';
import { topicTarget, type TopicView } from '#lib/utils/home-brief.ts';
import { goto } from '#lib/utils/navigation.ts';
import type { TaskRow } from '#lib/utils/task-tool.ts';

const GONE = 'What this came from is gone, so there is nothing to open.';

/** What the Home page hands the open helpers: what it holds right now, how to reload, and where to say a plain-words note. */
export interface HomeOpenContext {
	updates: () => UpdateItem[];
	tasks: () => TaskRow[];
	refresh: () => Promise<unknown>;
	say: (note: string) => void;
}

/** Opens an update: marks what its job reported read, then goes to the chat of the run behind it. */
export async function openUpdate(ctx: HomeOpenContext, update: UpdateItem) {
	const ids = ctx
		.updates()
		.filter((i) => i.job === update.job && !i.read)
		.map((i) => i.id);

	if (ids.length)
		void markUpdatesRead(ids).then(() => Promise.all([ctx.refresh(), updatesStore.refresh()]));

	try {
		ctx.say((await openUpdateTarget(update)) ?? '');
	} catch (error) {
		ctx.say(describeError(error));
	}
}

/** Opening a topic goes to the thing it came from (the whole card is the button). A catch-up topic is marked seen. */
export async function openTopic(ctx: HomeOpenContext, view: TopicView) {
	ctx.say('');

	if (view.origin.kind === 'updates') return openUpdate(ctx, view.origin.topic.latest);

	const topic = view.origin.topic;

	void markTopicSeen(topic.id).then(ctx.refresh);

	const target = topicTarget(topic.source, ctx.updates(), ctx.tasks());

	try {
		if (target.kind === 'update') await openUpdate(ctx, target.item);
		else if (target.kind === 'task') await openTask(target.task);
		else if (target.kind === 'task-by-id') {
			const task = (await listTasks()).find((t) => t.id === target.id);

			if (task) await openTask(task);
			else ctx.say(GONE);
		} else if (target.kind === 'run')
			await goto(RouterService.chat(await openRunChat(target.job, target.run)));
		else ctx.say(GONE);
	} catch (error) {
		ctx.say(describeError(error));
	}
}
