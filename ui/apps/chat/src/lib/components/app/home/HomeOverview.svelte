<script lang="ts">
	/**
	 * Home is a briefing, not a control board. Above the fold: a greeting with the live counts, "For you" (what needs an
	 * answer or an approval, three cards then "Show N more") and "Catch up" (updates grouped into topics). Everything else
	 * is a quiet folded header below, each with a link to its own page. Every button here navigates; nothing expands a row.
	 */
	import ArtifactShelf from './ArtifactShelf.svelte';
	import HomeBrief from './HomeBrief.svelte';
	import HomeFold from './HomeFold.svelte';
	import HomeForYou from './HomeForYou.svelte';
	import HomeRow from './HomeRow.svelte';
	import HomeSystems from './HomeSystems.svelte';
	import HomeTopics from './HomeTopics.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { type HomeSnapshot, loadHome } from '#lib/services/home.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { type SystemsState,systemsStatus } from '#lib/services/systems.service.ts';
	import { openTask } from '#lib/services/task-nav.ts';
	import { setTask } from '#lib/services/tasks.service.ts';
	import { openUpdateTarget } from '#lib/services/update-nav.ts';
	import { markUpdatesRead } from '#lib/services/updates.service.ts';
	import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
	import { modelActivity } from '#lib/stores/model-activity.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import { accessMark } from '#lib/utils/connectors.ts';
	import { type ForYouItem, forYouItems, type Topic, topicsToCatchUp } from '#lib/utils/home-brief.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import CalendarDotsIcon from 'phosphor-svelte/lib/CalendarDotsIcon';
	import ChatCircleIcon from 'phosphor-svelte/lib/ChatCircleIcon';
	import ListChecksIcon from 'phosphor-svelte/lib/ListChecksIcon';
	import { onDestroy, onMount } from 'svelte';

	let snap = $state<HomeSnapshot | null>(null);
	let systems = $state<SystemsState | null>(null);
	let updatedAt = $state<number | null>(null);
	let refreshing = $state(false);
	let note = $state('');
	let opened = $state({ chats: false, files: false, list: false, scheduled: false, systems: false });
	let timer: ReturnType<typeof setInterval> | undefined;
	let stopWatching: (() => void) | undefined;

	async function refresh() {
		refreshing = true;
		try {
			[snap, systems] = await Promise.all([loadHome(), systemsStatus().catch(() => null)]);
			updatedAt = Date.now();
		} finally {
			refreshing = false;
		}
	}

	/** The hash router keeps the query inside the hash (#/home?artifact=...). */
	function query(): URLSearchParams {
		return new URLSearchParams(typeof location === 'undefined' ? '' : (location.hash.split('?')[1] ?? ''));
	}

	onMount(() => {
		const q = query();

		void connectorsStore.refresh();

		void refresh().then(() => {
			// older links (#/home?task=..., #/home?update=...) go to the thing itself
			const task = (snap?.tasks ?? []).find((t) => t.id === q.get('task'));
			const update = (snap?.updates?.items ?? []).find((i) => i.id === q.get('update'));

			if (task) void openTask(task);
			else if (update) void openTopic({ latest: update, unread: update.read ? 0 : 1 });

			if (q.get('artifact')) opened.files = true;
		});
		timer = setInterval(refresh, 10_000);
		stopWatching = modelActivity.watch();
	});
	onDestroy(() => {
		clearInterval(timer);
		stopWatching?.();
	});

	/** Opening a topic marks what it holds read, then goes to the chat of the run behind its newest update. */
	async function openTopic(topic: Pick<Topic, 'latest'> & { unread: number }) {
		note = '';

		const ids = (snap?.updates?.items ?? []).filter((i) => i.job === topic.latest.job && !i.read).map((i) => i.id);

		if (ids.length) void markUpdatesRead(ids).then(() => Promise.all([refresh(), updatesStore.refresh()]));

		try {
			note = (await openUpdateTarget(topic.latest)) ?? '';
		} catch (error) {
			note = error instanceof Error ? error.message : String(error);
		}
	}

	const showJobs = (id?: string) => goto(id ? `${resolve(ROUTES.SCHEDULED)}/${id}` : resolve(ROUTES.SCHEDULED));

	const open = (item: ForYouItem) => (item.target.kind === 'task' ? openTask(item.target.task) : showJobs(item.target.job));

	async function markDone(item: ForYouItem) {
		if (item.target.kind !== 'task') return;

		try {
			await setTask(item.target.task.id, { status: 'done' });
			await refresh();
		} catch (error) {
			note = error instanceof Error ? error.message : String(error);
		}
	}

	/** "in 3 h", "5 min ago": the time as a person says it. */
	function relative(epoch: number | null | undefined): string {
		if (!epoch) return 'never';

		const seconds = Math.round(epoch - Date.now() / 1000);
		const abs = Math.abs(seconds);
		const text = abs < 90 ? 'a minute' : abs < 5400 ? `${Math.round(abs / 60)} min` : abs < 129600 ? `${Math.round(abs / 3600)} h` : `${Math.round(abs / 86400)} days`;

		return seconds >= 0 ? `in ${text}` : `${text} ago`;
	}

	const loaded = $derived(snap !== null);
	const jobs = $derived(snap?.jobs ?? []);
	const forYou = $derived(forYouItems(snap?.tasks ?? null, snap?.jobs ?? null));
	const topics = $derived(topicsToCatchUp(snap?.updates?.items ?? []));
	const onList = $derived((snap?.tasks ?? []).filter((t) => t.status === 'todo' || t.status === 'doing'));
	const files = $derived(snap?.artifacts ?? []);
	const chats = $derived(snap?.chats ?? []);
	const jobFor = (id: string | null) => (id ? jobs.find((j) => j.id === id) : undefined);
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-12 px-4 pb-16 pt-(--page-top) md:px-8 md:pt-8">
	<HomeBrief {loaded} onrefresh={refresh} {refreshing} todos={forYou.length} topics={topics.length} {updatedAt} />

	{#if note}<p class="-mt-6 text-caption text-muted-foreground" data-testid="home-note">{note}</p>{/if}

	<HomeForYou items={forYou} {loaded} ondone={markDone} onopen={open} />

	<HomeTopics {loaded} onall={() => goto(resolve(ROUTES.UPDATES))} onopen={openTopic} {topics} />

	<div class="flex flex-col gap-3" data-testid="home-more">
		<HomeFold bind:open={opened.list} count={onList.length || undefined} hint="What I am working on" id="list" title="On my list">
			{#if onList.length === 0}
				<p class="py-2 text-body-sm text-muted-foreground">Nothing on my list. When a chat has work in it, I put it here.</p>
			{/if}

			{#each onList as task (task.id)}
				<HomeRow icon={ListChecksIcon} id="task-{task.id}" onopen={() => openTask(task)} status={task.status === 'doing' ? (task.job ? (jobFor(task.job)?.running ? { text: 'Running now', tone: 'good' } : !jobFor(task.job)?.approved ? { text: 'Needs your approval', tone: 'attention' } : { text: `Scheduled ${relative(jobFor(task.job)?.nextRun)}`, tone: 'good' }) : { text: 'Working on it', tone: 'good' }) : { text: 'To do' }} subtitle={[task.source ? `From ${task.source}` : '', task.details].filter(Boolean).join(' · ') || `Added ${relative(task.created)}`} testid="list-row" title={task.title} />
			{/each}
		</HomeFold>

		<HomeFold bind:open={opened.scheduled} count={jobs.length || undefined} hint="Your recurring tasks" id="scheduled" link={{ label: 'See all', onclick: () => showJobs() }} title="Scheduled tasks">
			{#if snap && snap.jobs === null}
				<p class="py-2 text-body-sm text-muted-foreground">The chat store is not running, so scheduled tasks cannot be shown.</p>
			{:else if jobs.length === 0}
				<p class="py-2 text-body-sm text-muted-foreground">None yet. Ask in a chat, e.g. "every morning at 8, tell me if it will rain".</p>
			{/if}

			{#each jobs as job (job.id)}
				<HomeRow icon={CalendarDotsIcon} onopen={() => showJobs(job.id)} status={job.running ? { text: 'Running now', tone: 'good' } : !job.approved ? { text: 'Needs your approval', tone: 'attention' } : job.pausedByFailure ? { text: 'Failed 3 times', tone: 'bad' } : !job.enabled ? { text: 'Paused' } : { text: 'Active', tone: 'good' }} subtitle={`${job.schedule}${job.approved && job.enabled && job.nextRun ? ` · next ${relative(job.nextRun)}` : ''}${accessMark(job, connectorsStore.list)}`} testid="job-row" title={job.name} />
			{/each}
		</HomeFold>

		<HomeFold bind:open={opened.files} count={files.length || undefined} hint="Files I made" id="files" link={{ label: 'See all', onclick: () => sidePanel.show('files') }} title="Made for you">
			<div data-testid="home-artifacts">
				{#if files.length}
					<ArtifactShelf artifacts={files} initial={query().get('artifact')} limit={6} />
				{:else}
					<p class="py-2 text-body-sm text-muted-foreground">Nothing yet. Files I make in the sandbox show up here.</p>
				{/if}
			</div>
		</HomeFold>

		<HomeFold bind:open={opened.chats} hint="Pick up where you left off" id="chats" title="Recent chats">
			{#if chats.length === 0}<p class="py-2 text-body-sm text-muted-foreground">No chats yet.</p>{/if}

			{#each chats as chat (chat.id)}
				<HomeRow icon={ChatCircleIcon} onopen={() => goto(RouterService.chat(chat.id))} subtitle={relative(chat.lastModified / 1000)} title={chat.name || 'Untitled chat'} />
			{/each}
		</HomeFold>

		<HomeFold bind:open={opened.systems} hint="Model, store, sandbox" id="systems" link={{ label: 'Logs', onclick: () => sidePanel.show('logs') }} title="Systems">
			<HomeSystems approvals={snap?.approvals} onrefresh={refresh} {systems} />
		</HomeFold>
	</div>
</div>
