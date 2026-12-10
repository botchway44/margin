<script lang="ts">
	import { describeError } from '#lib/services/store-error.ts';
	/**
	 * Home is a briefing, not a control board. Above the fold: a greeting with the live counts, "For you" (what needs an
	 * answer or an approval, three cards then "Show N more") and "Catch up" (updates grouped into topics). Everything else
	 * is a quiet folded header below, each with a link to its own page. Every button here navigates; nothing expands a row.
	 */
	import ArtifactShelf from './ArtifactShelf.svelte';
	import HomeBand from './HomeBand.svelte';
	import HomeBrief from './HomeBrief.svelte';
	import HomeFold from './HomeFold.svelte';
	import HomeForYou from './HomeForYou.svelte';
	import HomeProjects from './HomeProjects.svelte';
	import HomeRow from './HomeRow.svelte';
	import HomeSystemsRow from './HomeSystemsRow.svelte';
	import HomeTopics from './HomeTopics.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { type HomeSnapshot } from '#lib/services/home.service.ts';
	import { lastHome, loadHomeCached } from '#lib/services/home-cache.ts';
	import { markTopicSeen, runCatchup } from '#lib/services/catchup.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { approveJob, openRunChat } from '#lib/services/schedule.service.ts';
	import { type SystemsState, systemsAct, systemsStatus } from '#lib/services/systems.service.ts';
	import { openTask } from '#lib/services/task-nav.ts';
	import { setTask } from '#lib/services/tasks.service.ts';
	import { openUpdateTarget } from '#lib/services/update-nav.ts';
	import type { UpdateItem } from '#lib/services/updates.service.ts';
	import { markUpdatesRead } from '#lib/services/updates.service.ts';
	import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import { scheduleText } from '#lib/utils/schedule-label.ts';
	import { accessMark } from '#lib/utils/connectors.ts';
	import { catchupNotice, catchupPill, type ForYouItem, forYouItems, topicTarget, topicViews, type TopicView } from '#lib/utils/home-brief.ts';
	import { chatsSummary, filesSummary, jobsSummary, listSummary } from '#lib/utils/home-summary.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import CalendarDotsIcon from 'phosphor-svelte/lib/CalendarDotsIcon';
	import ChatCircleIcon from 'phosphor-svelte/lib/ChatCircleIcon';
	import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
	import ListChecksIcon from 'phosphor-svelte/lib/ListChecksIcon';
	import { onDestroy, onMount } from 'svelte';

	let snap = $state<HomeSnapshot | null>(lastHome());
	/** the store has answered at least once: what is held stays on screen if a later refresh fails */
	let held = $state(lastHome() !== null);
	let systems = $state<SystemsState | null>(null);
	/** when the page last reloaded its data; only used for a store with no Catch me up */
	let reloadedAt = $state<number | null>(null);
	let now = $state(Date.now());
	/** true from the click on the refresh button until the store says the run has started */
	let checking = $state(false);
	let note = $state('');
	let restartingModel = $state(false);
	let opened = $state({ chats: false, files: false, list: false, pinned: true, scheduled: false });
	let timer: ReturnType<typeof setTimeout> | undefined;
	let clock: ReturnType<typeof setInterval> | undefined;
	let gone = false;

	async function refresh() {
		const [next, state] = await Promise.all([loadHomeCached(), systemsStatus().catch(() => null)]);

		systems = state;

		// a refresh that cannot reach the store keeps what is on screen; only a first look with nothing held shows the error
		if (next.store || !held) snap = next;

		if (next.store) held = true;

		reloadedAt = Date.now();
	}

	/** Re-reads Home every 10 s, and every 2 s while Catch me up is running (so the result appears as soon as it is ready) or while Margin is retrying the model (so the countdown moves). */
	async function poll() {
		await refresh().catch(() => undefined);

		if (!gone) timer = setTimeout(poll, snap?.catchup?.status === 'running' || systems?.model.retry?.phase === 'retrying' ? 2_000 : 10_000);
	}

	/** The Restart (or Start) button under the Systems line, shown after Margin stopped retrying the chat model. */
	async function restartModel(action: 'restart' | 'start') {
		restartingModel = true;
		note = '';

		const failed = await systemsAct('model', action);

		if (failed) note = `The chat model did not ${action}: ${failed}`;

		restartingModel = false;
		await refresh().catch(() => undefined);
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
			else if (update) void openUpdate(update);

			if (q.get('artifact')) opened.files = true;
		});
		timer = setTimeout(poll, 10_000);
		clock = setInterval(() => (now = Date.now()), 20_000);
	});
	onDestroy(() => {
		gone = true;
		clearTimeout(timer);
		clearInterval(clock);
	});

	const said = (error: unknown) => describeError(error);

	/** Opens an update: marks what its job reported read, then goes to the chat of the run behind it. */
	async function openUpdate(update: UpdateItem) {
		const ids = (snap?.updates?.items ?? []).filter((i) => i.job === update.job && !i.read).map((i) => i.id);

		if (ids.length) void markUpdatesRead(ids).then(() => Promise.all([refresh(), updatesStore.refresh()]));

		try {
			note = (await openUpdateTarget(update)) ?? '';
		} catch (error) {
			note = said(error);
		}
	}

	/** Opening a topic goes to the thing it came from (the whole card is the button). A catch-up topic is marked seen. */
	async function openTopic(view: TopicView) {
		note = '';

		if (view.origin.kind === 'updates') return openUpdate(view.origin.topic.latest);

		const topic = view.origin.topic;

		void markTopicSeen(topic.id).then(refresh);

		const target = topicTarget(topic.source, snap?.updates?.items ?? [], snap?.tasks ?? []);

		try {
			if (target.kind === 'update') await openUpdate(target.item);
			else if (target.kind === 'task') await openTask(target.task);
			else if (target.kind === 'run') await goto(RouterService.chat(await openRunChat(target.job, target.run)));
			else note = 'What this came from is gone, so there is nothing to open.';
		} catch (error) {
			note = said(error);
		}
	}

	/** The refresh button runs Catch me up now (a store without it just reloads). A refusal is said in plain words. */
	async function checkNow() {
		note = '';

		if (!snap?.catchup) return void (await refresh());

		checking = true;

		const outcome = await runCatchup();

		checking = false;

		if (!outcome.ok && !outcome.waiting) note = outcome.reason;

		await refresh();
	}

	async function approveCatchup() {
		const outcome = await approveJob(snap?.catchup?.jobId ?? '');

		if (!outcome.ok && !outcome.cancelled) note = outcome.error ?? 'It was not approved.';

		await refresh();
	}

	async function openCatchupRun(runId: string) {
		try {
			await goto(RouterService.chat(await openRunChat(snap?.catchup?.jobId ?? '', runId)));
		} catch (error) {
			note = said(error);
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
			note = describeError(error);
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

	const gate = createLoadGate(() => ({ count: held ? 1 : 0, failed: snap !== null && !snap.store, loaded: snap !== null }));
	/** false while the first answer has not come (skeletons); the empty messages below only ever show after it */
	const loaded = $derived(gate.view !== 'loading');
	const jobs = $derived(snap?.jobs ?? []);
	const forYou = $derived(forYouItems(snap?.tasks ?? null, snap?.jobs ?? null));
	const topics = $derived(topicViews(snap?.catchup ?? null, snap?.updates?.items ?? []).views);
	const pill = $derived(catchupPill(snap?.catchup ?? null, now, checking, reloadedAt));
	const notice = $derived(catchupNotice(snap?.catchup ?? null));
	const onList = $derived((snap?.tasks ?? []).filter((t) => t.status === 'todo' || t.status === 'doing'));
	const files = $derived(snap?.artifacts ?? []);
	const chats = $derived(snap?.chats ?? []);
	const pinnedChats = $derived(snap?.pinned ?? []);
	const jobFor = (id: string | null) => (id ? jobs.find((j) => j.id === id) : undefined);
</script>

<HomeBand>
	<HomeBrief failed={gate.view === 'error'} {loaded} {notice} onapprove={approveCatchup} onopenrun={openCatchupRun} onrefresh={checkNow} {pill} todos={forYou.length} topics={topics.length} />

	{#if note}<p class="-mt-6 text-caption text-muted-foreground" data-testid="home-note">{note}</p>{/if}

	{#if gate.view === 'error'}
		<LoadError back={false} onretry={() => gate.retry(refresh)} testid="home" what="Home" />
	{:else}
		<HomeForYou items={forYou} {loaded} ondone={markDone} onopen={open} />
	{/if}
</HomeBand>

{#if gate.view !== 'error'}
<div class="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 pb-16 pt-8 md:px-8">
	<HomeTopics {loaded} onall={() => goto(resolve(ROUTES.UPDATES))} onopen={openTopic} {topics} />

	<div class="flex flex-col gap-3" data-testid="home-more">
		<HomeFold bind:open={opened.list} count={onList.length || undefined} id="list" summary={listSummary(onList)} title="On my list" tone="default">
			{#if !loaded}
				<SkeletonRows class="py-2" count={2} rowClass="h-14 rounded-xl" />
			{:else if onList.length === 0}
				<p class="py-2 text-body-sm text-muted-foreground">Nothing on my list. When a chat has work in it, I put it here.</p>
			{/if}

			{#each onList as task (task.id)}
				<HomeRow icon={ListChecksIcon} id="task-{task.id}" onopen={() => openTask(task)} status={task.status === 'doing' ? (task.job ? (jobFor(task.job)?.running ? { text: 'Running now', tone: 'good' } : !jobFor(task.job)?.approved ? { text: 'Needs your approval', tone: 'attention' } : { text: `Scheduled ${relative(jobFor(task.job)?.nextRun)}`, tone: 'good' }) : { text: 'Working on it', tone: 'good' }) : { text: 'To do' }} subtitle={[task.source ? `From ${task.source}` : '', task.details].filter(Boolean).join(' · ') || `Added ${relative(task.created)}`} testid="list-row" title={task.title} />
			{/each}
		</HomeFold>

		<HomeFold bind:open={opened.scheduled} count={jobs.length || undefined} id="scheduled" summary={jobsSummary(jobs, relative)} link={{ label: 'See all', onclick: () => showJobs() }} title="Scheduled tasks">
			{#if !loaded}
				<SkeletonRows class="py-2" count={2} rowClass="h-14 rounded-xl" />
			{:else if snap && snap.jobs === null}
				<p class="py-2 text-body-sm text-muted-foreground">The chat store is not running, so scheduled tasks cannot be shown.</p>
			{:else if jobs.length === 0}
				<p class="py-2 text-body-sm text-muted-foreground">None yet. Ask in a chat, e.g. "every morning at 8, tell me if it will rain".</p>
			{/if}

			{#each jobs as job (job.id)}
				<HomeRow icon={CalendarDotsIcon} onopen={() => showJobs(job.id)} status={job.running ? { text: 'Running now', tone: 'good' } : !job.approved ? { text: 'Needs your approval', tone: 'attention' } : job.pausedByFailure ? { text: 'Failed 3 times', tone: 'bad' } : !job.enabled ? { text: 'Paused' } : { hint: job.nextRun ? `Active: next run ${relative(job.nextRun)}.` : undefined, text: 'Active', tone: 'good' }} subtitle={`${scheduleText(job.schedule)}${job.approved && job.enabled && job.nextRun ? ` · next ${relative(job.nextRun)}` : ''}${accessMark(job, connectorsStore.list)}`} testid="job-row" title={job.name} />
			{/each}
		</HomeFold>

		<HomeFold bind:open={opened.files} count={files.length || undefined} id="files" summary={filesSummary(files)} link={{ label: 'See all', onclick: () => sidePanel.show('files') }} title="Made for you">
			<div data-testid="home-artifacts">
				{#if !loaded}
					<SkeletonRows class="py-2" count={1} rowClass="h-28 rounded-xl" />
				{:else if files.length}
					<ArtifactShelf artifacts={files} initial={query().get('artifact')} limit={6} />
				{:else}
					<p class="py-2 text-body-sm text-muted-foreground">Nothing yet. Files I make in the sandbox show up here.</p>
				{/if}
			</div>
		</HomeFold>

		<!-- chats the person pinned: only while there are some (an empty fold would be a stub) -->
		{#if pinnedChats.length}
			<HomeFold bind:open={opened.pinned} count={pinnedChats.length} id="pinned" summary={pinnedChats[0].name || 'Untitled chat'} title="Pinned chats">
				{#each pinnedChats as chat (chat.id)}
					<HomeRow icon={PushPinIcon} onopen={() => goto(RouterService.chat(chat.id))} subtitle={relative(chat.lastModified / 1000)} testid="home-pinned-row" title={chat.name || 'Untitled chat'} />
				{/each}
			</HomeFold>
		{/if}

		<HomeProjects />

		<HomeFold bind:open={opened.chats} id="chats" summary={chatsSummary(chats, relative)} title="Recent chats">
			{#if !loaded}
				<SkeletonRows class="py-2" count={3} rowClass="h-14 rounded-xl" />
			{:else if chats.length === 0}
				<p class="py-2 text-body-sm text-muted-foreground">No chats yet.</p>
			{/if}

			{#each chats as chat (chat.id)}
				<HomeRow icon={ChatCircleIcon} onopen={() => goto(RouterService.chat(chat.id))} subtitle={relative(chat.lastModified / 1000)} title={chat.name || 'Untitled chat'} />
			{/each}
		</HomeFold>

		<HomeSystemsRow onopen={() => goto(resolve(ROUTES.SYSTEMS))} onrestart={restartModel} restarting={restartingModel} {systems} />
	</div>
</div>
{/if}
