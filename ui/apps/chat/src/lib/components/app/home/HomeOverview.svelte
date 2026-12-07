<script lang="ts">
	/**
	 * Home: what waits for you, what I am doing for you, what runs on a schedule, what I made, what happened, and a
	 * control panel for the parts of the app. Every section is rows (icon, title, one line, status, action), shown as
	 * one list or as a two-column grid; the choice is kept with the other settings.
	 */
	import ArtifactShelf from './ArtifactShelf.svelte';
	import HomeRow from './HomeRow.svelte';
	import LiveLine from './LiveLine.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import DialogSettingsChat from '#lib/components/app/dialogs/DialogSettingsChat.svelte';
	import { appStorage } from '#lib/services/app-storage.ts';
	import { type HomeSnapshot, loadHome } from '#lib/services/home.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { runJob, setJobEnabled } from '#lib/services/schedule.service.ts';
	import { getServerConfig, type PartAction, type PartName, type ServerConfig, setServerConfig, systemsAct, type SystemsState, systemsStatus } from '#lib/services/systems.service.ts';
	import { doInBackground, removeTask, setTask } from '#lib/services/tasks.service.ts';
	import { markUpdatesRead } from '#lib/services/updates.service.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { modelActivity } from '#lib/stores/model-activity.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { when } from '#lib/utils/schedule-tool.ts';
	import ArrowRightIcon from 'phosphor-svelte/lib/ArrowRightIcon';
	import BellIcon from 'phosphor-svelte/lib/BellIcon';
	import CalendarDotsIcon from 'phosphor-svelte/lib/CalendarDotsIcon';
	import ChatCircleIcon from 'phosphor-svelte/lib/ChatCircleIcon';
	import CheckSquareOffsetIcon from 'phosphor-svelte/lib/CheckSquareOffsetIcon';
	import CpuIcon from 'phosphor-svelte/lib/CpuIcon';
	import CubeIcon from 'phosphor-svelte/lib/CubeIcon';
	import DatabaseIcon from 'phosphor-svelte/lib/DatabaseIcon';
	import FolderOpenIcon from 'phosphor-svelte/lib/FolderOpenIcon';
	import ListChecksIcon from 'phosphor-svelte/lib/ListChecksIcon';
	import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
	import NotePencilIcon from 'phosphor-svelte/lib/NotePencilIcon';
	import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';
	import RowsIcon from 'phosphor-svelte/lib/RowsIcon';
	import PulseIcon from 'phosphor-svelte/lib/PulseIcon';
	import ShieldCheckIcon from 'phosphor-svelte/lib/ShieldCheckIcon';
	import SquaresFourIcon from 'phosphor-svelte/lib/SquaresFourIcon';
	import WarningIcon from 'phosphor-svelte/lib/WarningIcon';
	import { onDestroy, onMount } from 'svelte';

	type Filter = 'all' | 'review' | 'list' | 'scheduled' | 'files' | 'updates' | 'systems';

	const LAYOUT_KEY = 'LlamaUi.homeLayout';
	const FILTERS: { id: Filter; label: string }[] = [
		{ id: 'all', label: 'All' },
		{ id: 'review', label: 'To review' },
		{ id: 'list', label: 'My list' },
		{ id: 'scheduled', label: 'Scheduled' },
		{ id: 'files', label: 'Files' },
		{ id: 'updates', label: 'Updates' },
		{ id: 'systems', label: 'Systems' }
	];

	let snap = $state<HomeSnapshot | null>(null);
	let systems = $state<SystemsState | null>(null);
	let settingsOpen = $state(false);
	let settingsSection = $state('schedule');
	let busy = $state(false);
	let note = $state('');
	let sendingBack = $state<string | null>(null);
	let comment = $state('');
	let open = $state<string | null>(null);
	let search = $state('');
	let filter = $state<Filter>('all');
	let layout = $state<'list' | 'grid'>(appStorage.getItem(LAYOUT_KEY) === 'grid' ? 'grid' : 'list');
	let working = $state<string | null>(null);
	let timer: ReturnType<typeof setInterval> | undefined;
	let stopWatching: (() => void) | undefined;

	async function refresh() {
		[snap, systems] = await Promise.all([loadHome(), systemsStatus().catch(() => null)]);

		if (systems?.desktop && !serverConfig) serverConfig = await getServerConfig();
	}

	/** The hash router keeps the query inside the hash (#/home?task=...). */
	function query(): URLSearchParams {
		return new URLSearchParams(typeof location === 'undefined' ? '' : (location.hash.split('?')[1] ?? ''));
	}

	onMount(() => {
		const q = query();

		void refresh().then(() => {
			const task = q.get('task');
			const update = q.get('update');

			if (task) {
				open = `task-${task}`;
				setTimeout(() => document.getElementById(`task-${task}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
			}

			if (update) toggleUpdate(update, false);

			if (q.get('settings') === 'schedule') openSettings('schedule');
		});
		timer = setInterval(refresh, 10_000);
		stopWatching = modelActivity.watch();
	});
	onDestroy(() => {
		clearInterval(timer);
		stopWatching?.();
	});

	function setLayout(next: 'list' | 'grid') {
		layout = next;
		appStorage.setItem(LAYOUT_KEY, next);
	}

	function toggle(id: string) {
		open = open === id ? null : id;
	}

	/** Opening an update shows all of it and marks it read. */
	function toggleUpdate(id: string, read: boolean) {
		toggle(`update-${id}`);

		if (!read) void markUpdatesRead([id]).then(() => Promise.all([refresh(), updatesStore.refresh()]));
	}

	/** The task an update is about ("Ready for your review: <title>"), if it is still on the list. */
	function taskFor(title: string) {
		const name = title.replace(/^Ready for your review:\s*/, '');

		return name === title ? undefined : tasks.find((t) => t.title === name);
	}

	function showTask(id: string) {
		open = `task-${id}`;
		document.getElementById(`task-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	}

	function openSettings(section: string) {
		settingsSection = section;
		settingsOpen = true;
	}

	async function act(work: () => Promise<unknown>, done: string) {
		busy = true;
		try {
			await work();
			note = done;
			await refresh();
		} catch (error) {
			note = error instanceof Error ? error.message : String(error);
		} finally {
			busy = false;
		}
	}

	let serverConfig = $state<ServerConfig | null>(null);
	let draft = $state<Record<string, string> | null>(null);

	const CONFIG_FIELDS: { key: string; label: string; help: string; show?: (v: string) => string }[] = [
		{ help: 'How much of the chat the model sees at once. More uses more memory.', key: 'CONTEXT', label: 'Context window', show: (v) => `${Number(v) / 1024}K tokens` },
		{ help: 'How the model\'s memory of the chat is stored. f16 is exact and biggest; q4_0 is smallest.', key: 'CACHE_TYPE', label: 'KV cache type' },
		{ help: '99 puts every layer on the GPU (fastest).', key: 'GPU_LAYERS', label: 'GPU layers' },
		{ help: 'Answers at once. Each one gets the context divided by this.', key: 'PARALLEL', label: 'Parallel slots' },
		{ help: 'Faster attention; turn off only to rule it out.', key: 'FLASH_ATTN', label: 'Flash attention' },
		{ help: 'A small helper that guesses ahead to write faster.', key: 'DRAFTER', label: 'Speed-up drafter' },
		{ help: 'A small model writes summaries (1) or the chat model does (0).', key: 'SUMMARIZER', label: 'Summary model', show: (v) => (v === '1' ? 'on' : 'off') },
		{ help: 'Seconds the summary model stays loaded after use.', key: 'SUMMARY_IDLE', label: 'Summary model idle (s)' }
	];

	async function openConfigure() {
		if (open === 'configure') return void (open = null);

		serverConfig = await getServerConfig();
		draft = serverConfig ? { ...serverConfig.config } : null;
		open = serverConfig ? 'configure' : null;

		if (!serverConfig) note = 'Could not read the settings: quit and reopen the desktop app.';
	}

	async function saveConfig(restart: boolean) {
		if (!draft) return;

		const error = await setServerConfig($state.snapshot(draft));

		if (error) return void (note = error);

		serverConfig = await getServerConfig();
		open = null;
		note = restart ? 'Saved. Restarting the model...' : 'Saved. It applies the next time the model starts.';

		if (restart) await control('model', 'restart', 'Restart the chat model');
	}

	async function control(name: PartName | 'docker' | 'logs', action: PartAction | 'open', label: string) {
		working = `${name}:${action}`;
		note = `${label}...`;
		const error = await systemsAct(name, action);

		note = error ?? `${label}: done.`;
		working = null;
		await refresh();
	}

	/** "in 3 h", "5 min ago": the time as a person says it. */
	function relative(epoch: number | null | undefined): string {
		if (!epoch) return 'never';

		const seconds = Math.round(epoch - Date.now() / 1000);
		const abs = Math.abs(seconds);
		const text = abs < 90 ? 'a minute' : abs < 5400 ? `${Math.round(abs / 60)} min` : abs < 129600 ? `${Math.round(abs / 3600)} h` : `${Math.round(abs / 86400)} days`;

		return seconds >= 0 ? `in ${text}` : `${text} ago`;
	}

	const matches = (...texts: (string | null | undefined)[]) => !search.trim() || texts.some((t) => t?.toLowerCase().includes(search.trim().toLowerCase()));
	const shows = (section: Filter) => filter === 'all' || filter === section;

	const jobs = $derived((snap?.jobs ?? []).filter((j) => matches(j.name, j.prompt, j.schedule)));
	const waiting = $derived(jobs.filter((j) => !j.approved));
	const failed = $derived(jobs.filter((j) => j.approved && j.pausedByFailure));
	const nextUp = $derived(jobs.filter((j) => j.approved && j.enabled && j.nextRun).sort((a, b) => (a.nextRun ?? 0) - (b.nextRun ?? 0))[0]);
	const tasks = $derived((snap?.tasks ?? []).filter((t) => matches(t.title, t.details, t.note, t.source)));
	const toReview = $derived(tasks.filter((t) => t.status === 'review'));
	const needInput = $derived(tasks.filter((t) => t.status === 'input'));
	const onList = $derived(tasks.filter((t) => t.status === 'todo' || t.status === 'doing'));
	const finished = $derived(tasks.filter((t) => t.status === 'done').sort((x, y) => y.updated - x.updated));
	const updates = $derived((snap?.updates?.items ?? []).filter((i) => matches(i.title, i.body, i.jobName)));
	const unread = $derived(updates.filter((i) => !i.read));
	const files = $derived((snap?.artifacts ?? []).filter((f) => matches(f.name, f.path, f.preview)));
	const chats = $derived((snap?.chats ?? []).filter((c) => matches(c.name)));
	const reviewCount = $derived(toReview.length + needInput.length + waiting.length + failed.length + unread.length);
	const jobFor = (id: string | null) => (id ? (snap?.jobs ?? []).find((j) => j.id === id) : undefined);
	const grid = $derived(layout === 'grid' ? 'grid grid-cols-1 gap-x-10 md:grid-cols-2' : 'flex min-w-0 flex-col');
	const hour = new Date().getHours();
	const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
</script>

{#snippet heading(title: string, count?: number, more?: { label: string; onclick: () => void })}
	<div class="mb-1 flex items-center justify-between gap-2">
		<h2 class="text-body font-medium">
			{title}
			{#if count}<span class="ml-1 text-caption text-muted-foreground">{count}</span>{/if}
		</h2>

		{#if more}
			<button class="flex items-center gap-1 text-body-sm text-muted-foreground hover:text-foreground" onclick={more.onclick} type="button">
				{more.label} <ArrowRightIcon size={14} />
			</button>
		{/if}
	</div>
{/snippet}

<div class="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h1 class="font-serif text-display font-normal tracking-tight">{greeting}</h1>

			<p class="text-body-sm text-muted-foreground">
				{new Date().toLocaleDateString([], { day: 'numeric', month: 'long', weekday: 'long' })}.
				{#if !snap}
					Loading...
				{:else if reviewCount === 0}
					Nothing needs you.{onList.length ? ` ${onList.length} on my list.` : ''}{nextUp ? ` Next: "${nextUp.name}" ${relative(nextUp.nextRun)}.` : ''}
				{:else}
					{reviewCount} thing{reviewCount === 1 ? '' : 's'} for you to review.{onList.length ? ` ${onList.length} on my list.` : ''}
				{/if}
			</p>
		</div>

		<Button class="gap-1.5" onclick={() => conversationsStore.openNewChat({ inNewTab: true })}>
			<NotePencilIcon size={16} /> New chat
		</Button>
	</div>

	<div class="flex flex-wrap items-center gap-2">
		<label class="flex min-w-48 flex-1 items-center gap-2 rounded-lg bg-muted px-3 py-2">
			<MagnifyingGlassIcon class="text-muted-foreground" size={16} />

			<input bind:value={search} class="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-sm shadow-none ring-0 outline-none focus:ring-0" placeholder="Search" />
		</label>

		<div class="-mx-1 flex max-w-full overflow-x-auto rounded-lg bg-muted p-0.5 [scrollbar-width:none]" role="tablist">
			{#each FILTERS as f (f.id)}
				<button aria-selected={filter === f.id} class="shrink-0 rounded-md px-2.5 py-1 text-body-sm {filter === f.id ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground'}" onclick={() => (filter = f.id)} role="tab" type="button">{f.label}</button>
			{/each}
		</div>

		<div class="flex rounded-lg bg-muted p-0.5" data-testid="layout-toggle">
			<button aria-label="One list" aria-pressed={layout === 'list'} class="rounded-md p-1.5 {layout === 'list' ? 'bg-background' : 'text-muted-foreground'}" onclick={() => setLayout('list')} type="button"><RowsIcon size={16} /></button>

			<button aria-label="Two columns" aria-pressed={layout === 'grid'} class="rounded-md p-1.5 {layout === 'grid' ? 'bg-background' : 'text-muted-foreground'}" onclick={() => setLayout('grid')} type="button"><SquaresFourIcon size={16} /></button>
		</div>
	</div>

	{#if note}<p class="-mt-4 text-caption text-muted-foreground" data-testid="home-note">{note}</p>{/if}

	{#if shows('review')}
		<section class="min-w-0">
			{@render heading('For you to review', reviewCount)}

			{#if snap && reviewCount === 0}<p class="py-2 text-body-sm text-muted-foreground">Nothing is waiting for you.</p>{/if}

			<div class={grid}>
				{#each toReview as task (task.id)}
					<HomeRow icon={CheckSquareOffsetIcon} id="task-{task.id}" ontoggle={() => toggle(`task-${task.id}`)} open={open === `task-${task.id}`} status={{ text: 'Ready', tone: 'attention' }} subtitle={`${task.note.replace(/\s+/g, ' ')}`} title={task.title}>
						{#snippet actions()}
							<Button disabled={busy} onclick={() => act(() => setTask(task.id, { status: 'done' }), 'Closed.')} size="sm" variant="secondary">Looks good: close it</Button>

							<Button disabled={busy} onclick={() => { sendingBack = task.id; comment = ''; open = `task-${task.id}`; }} size="sm" variant="ghost">Send back...</Button>
						{/snippet}

						{#snippet detail()}
							<div class="space-y-2">
								<p class="text-caption text-muted-foreground">Finished {relative(task.updated)}{task.source ? ` · from ${task.source}` : ''}</p>

								<p class="whitespace-pre-wrap rounded-lg bg-muted p-3 text-body-sm">{task.note}</p>

								{#if sendingBack === task.id}
									<textarea bind:value={comment} class="w-full rounded-lg border bg-background p-2 text-body-sm" placeholder="What should be changed?" rows="2"></textarea>

									<div class="flex gap-2">
										<Button disabled={busy || !comment.trim()} onclick={() => act(() => setTask(task.id, { comment, status: 'todo' }).then(() => { sendingBack = null; comment = ''; }), 'Sent back.')} size="sm">Send back</Button>

										<Button onclick={() => (sendingBack = null)} size="sm" variant="ghost">Cancel</Button>
									</div>
								{:else}
									<Button disabled={busy} onclick={() => act(() => removeTask(task.id), 'Deleted.')} size="sm" variant="ghost">Delete</Button>
								{/if}
							</div>
						{/snippet}
					</HomeRow>
				{/each}

				{#each needInput as task (task.id)}
					<HomeRow icon={QuestionIcon} id="task-{task.id}" ontoggle={() => toggle(`task-${task.id}`)} open={open === `task-${task.id}`} status={{ text: 'Needs your input', tone: 'attention' }} subtitle={task.note.replace(/\s+/g, ' ')} testid="input-row" title={task.title}>
						{#snippet actions()}
							<Button disabled={busy} onclick={() => { sendingBack = task.id; comment = ''; open = `task-${task.id}`; }} size="sm" variant="secondary">Answer...</Button>
						{/snippet}

						{#snippet detail()}
							<div class="space-y-2">
								<p class="text-caption text-muted-foreground">Asked {relative(task.updated)}{task.source ? ` · from ${task.source}` : ''}</p>

								<p class="whitespace-pre-wrap rounded-lg bg-muted p-3 text-body-sm">{task.note}</p>

								<textarea bind:value={comment} class="w-full rounded-lg border bg-background p-2 text-body-sm" onfocus={() => (sendingBack = task.id)} placeholder="Your answer" rows="2"></textarea>

								<Button disabled={busy || !comment.trim() || sendingBack !== task.id} onclick={() => act(() => setTask(task.id, { comment, status: 'todo' }).then(() => { sendingBack = null; comment = ''; }), 'Answered: it is back on my list.')} size="sm">Send answer</Button>
							</div>
						{/snippet}
					</HomeRow>
				{/each}

				{#each waiting as job (job.id)}
					<HomeRow icon={CalendarDotsIcon} status={{ text: 'Needs your approval', tone: 'attention' }} subtitle={`${job.schedule} · ${job.prompt.replace(/\s+/g, ' ')}`} title={job.name}>
						{#snippet actions()}<Button onclick={() => openSettings('schedule')} size="sm" variant="secondary">Review</Button>{/snippet}
					</HomeRow>
				{/each}

				{#each failed as job (job.id)}
					<HomeRow icon={WarningIcon} status={{ text: 'Failed 3 times', tone: 'bad' }} subtitle="Paused until you look at it" title={job.name}>
						{#snippet actions()}<Button onclick={() => openSettings('schedule')} size="sm" variant="secondary">Look</Button>{/snippet}
					</HomeRow>
				{/each}
			</div>
		</section>
	{/if}

	{#if shows('list')}
		<section class="min-w-0">
			{@render heading('On my list for you', onList.length)}


			{#if snap && snap.tasks === null}
				<p class="py-2 text-body-sm text-muted-foreground">The chat store is not running, so tasks cannot be shown.</p>
			{:else if snap && onList.length === 0}
				<p class="py-2 text-body-sm text-muted-foreground">Nothing on my list. When a chat has work in it, I put it here.</p>
			{/if}

			<div class={grid}>
				{#each onList as task (task.id)}
					<HomeRow icon={ListChecksIcon} id="task-{task.id}" ontoggle={() => toggle(`task-${task.id}`)} open={open === `task-${task.id}`} status={task.status === 'doing' ? (task.job ? (jobFor(task.job)?.running ? { text: 'Running now', tone: 'good' } : !jobFor(task.job)?.approved ? { text: 'Scheduled · needs your approval', tone: 'attention' } : { text: `Scheduled ${relative(jobFor(task.job)?.nextRun)}`, tone: 'good' }) : { text: 'Working on it', tone: 'good' }) : { text: 'To do' }} subtitle={[task.source ? `From ${task.source}` : '', task.details].filter(Boolean).join(' · ') || `Added ${relative(task.created)}`} title={task.title}>
						{#snippet actions()}
							{#if task.status === 'todo'}
								<Button disabled={busy} onclick={() => act(() => doInBackground(task.id).then((r) => { note = r.message; }), '')} size="sm" variant="secondary">Do it in the background</Button>
							{/if}
						{/snippet}

						{#snippet detail()}
							<div class="space-y-2">
								{#if task.details}<p class="text-body-sm">{task.details}</p>{/if}

								{#if task.log.length}<p class="text-caption text-muted-foreground">{task.log[task.log.length - 1].who === 'person' ? 'You' : 'I'} said: {task.log[task.log.length - 1].text}</p>{/if}

								<div class="flex gap-2">
									<Button disabled={busy} onclick={() => act(() => setTask(task.id, { status: 'done' }), 'Closed.')} size="sm" variant="ghost">Close</Button>

									<Button disabled={busy || Boolean(task.job)} onclick={() => act(() => removeTask(task.id), 'Deleted.')} size="sm" variant="ghost">Delete</Button>
								</div>
							</div>
						{/snippet}
					</HomeRow>
				{/each}
			</div>

			{#if finished.length}
				<details class="mt-2 text-caption text-muted-foreground">
					<summary class="cursor-pointer">{finished.length} done</summary>

					{#each finished.slice(0, 8) as task (task.id)}<p class="py-0.5">{task.title}</p>{/each}
				</details>
			{/if}
		</section>
	{/if}

	{#if shows('scheduled')}
		<section class="min-w-0">
			{@render heading('Scheduled tasks', jobs.length, { label: 'Manage', onclick: () => openSettings('schedule') })}

			{#if snap && snap.jobs === null}
				<p class="py-2 text-body-sm text-muted-foreground">The chat store is not running, so scheduled tasks cannot be shown.</p>
			{:else if snap && jobs.length === 0}
				<p class="py-2 text-body-sm text-muted-foreground">None yet. Ask in a chat, e.g. "every morning at 8, tell me if it will rain".</p>
			{/if}

			<div class={grid}>
				{#each jobs as job (job.id)}
					<HomeRow
						icon={CalendarDotsIcon}
						ontoggle={() => toggle(`job-${job.id}`)}
						open={open === `job-${job.id}`}
						status={job.running ? { text: 'Running now', tone: 'good' } : !job.approved ? { text: 'Needs your approval', tone: 'attention' } : job.pausedByFailure ? { text: 'Failed 3 times', tone: 'bad' } : !job.enabled ? { text: 'Paused' } : { text: 'Active', tone: 'good' }}
						subtitle={`${job.schedule}${job.approved && job.enabled && job.nextRun ? ` · next ${relative(job.nextRun)}` : ''}`}
						title={job.name}
					>
						{#snippet actions()}
							{#if job.approved}
								<Button disabled={busy || job.running} onclick={() => act(() => runJob(job.id), 'Started.')} size="sm" variant="secondary">Run now</Button>
							{:else}
								<Button onclick={() => openSettings('schedule')} size="sm" variant="secondary">Review</Button>
							{/if}
						{/snippet}

						{#snippet detail()}
							<div class="space-y-2">
								<p class="whitespace-pre-wrap rounded-lg bg-muted p-3 text-caption">{job.prompt}</p>

								<p class="text-caption text-muted-foreground">
									{job.lastRun ? `Last run ${relative(job.lastRun)}: ${job.lastStatus}.` : 'Has not run yet.'}{job.approved && job.enabled && job.nextRun ? ` Next ${when(job.nextRun)}.` : ''}
								</p>

								{#if job.approved && !job.pausedByFailure}
									<Button disabled={busy} onclick={() => act(() => setJobEnabled(job.id, !job.enabled), job.enabled ? 'Paused.' : 'Resumed.')} size="sm" variant="ghost">{job.enabled ? 'Pause' : 'Resume'}</Button>
								{/if}
							</div>
						{/snippet}
					</HomeRow>
				{/each}
			</div>
		</section>
	{/if}

	{#if shows('files')}
		<section data-testid="home-artifacts">
			{@render heading('Made for you', files.length)}

			{#if files.length}
				<ArtifactShelf artifacts={files} initial={query().get('artifact')} {layout} />
			{:else if snap}
				<p class="py-2 text-body-sm text-muted-foreground">Nothing yet. Files I make in the sandbox show up here.</p>
			{/if}
		</section>
	{/if}

	{#if shows('updates')}
		<div class="grid min-w-0 grid-cols-1 gap-8 {layout === 'grid' ? 'md:grid-cols-2' : ''}">
			<section class="min-w-0">
				{@render heading('Latest updates', unread.length, { label: 'All', onclick: () => openSettings('updates') })}

				{#if snap?.updates && updates.length === 0}<p class="py-2 text-body-sm text-muted-foreground">Nothing yet.</p>{/if}

				{#each updates.slice(0, 6) as item (item.id)}
					{@const task = taskFor(item.title)}
					<HomeRow dot={!item.read} icon={BellIcon} ontoggle={() => toggleUpdate(item.id, item.read)} open={open === `update-${item.id}`} subtitle={`${item.jobName} · ${relative(item.time)}`} testid="update-item" title={item.title}>
						{#snippet detail()}
							<div class="space-y-2" data-testid="update-detail">
								{#if item.body}<p class="whitespace-pre-wrap text-body-sm">{item.body}</p>{/if}

								{#if task}
									<Button onclick={() => showTask(task.id)} size="sm" variant="secondary">Open the task</Button>
								{:else if item.job && item.job !== 'tasks'}
									<Button onclick={() => openSettings('schedule')} size="sm" variant="secondary">Open the job</Button>
								{/if}
							</div>
						{/snippet}
					</HomeRow>
				{/each}
			</section>

			<section class="min-w-0">
				{@render heading('Recent chats')}

				{#if snap?.chats && chats.length === 0}<p class="py-2 text-body-sm text-muted-foreground">No chats yet.</p>{/if}

				{#each chats as chat (chat.id)}
					<HomeRow icon={ChatCircleIcon} ontoggle={() => goto(RouterService.chat(chat.id))} subtitle={relative(chat.lastModified / 1000)} title={chat.name || 'Untitled chat'} />
				{/each}
			</section>
		</div>
	{/if}

	{#if shows('systems')}
		<section data-testid="home-systems">
			{@render heading('Systems', undefined, { label: 'Logs', onclick: () => sidePanel.show('logs') })}

			<div class="mb-2 rounded-xl border border-border p-3" data-testid="glance-live">
				<div class="flex items-center justify-between text-caption text-muted-foreground">
					<span class="flex items-center gap-1.5">
						<span class="relative flex size-2">
							{#if modelActivity.busy}<span class="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60"></span>{/if}

							<span class="relative inline-flex size-2 rounded-full {modelActivity.reachable ? (modelActivity.busy ? 'bg-primary' : 'bg-muted-foreground/50') : 'bg-destructive'}"></span>
						</span>
						{modelActivity.reachable ? (modelActivity.busy ? 'The model is writing' : 'The model is idle') : 'The model is offline'}
					</span>

					<span class="tabular-nums">{modelActivity.value} tokens/s · context {Math.round(modelActivity.context * 100)}%</span>
				</div>

				<div class="h-24">
					<LiveLine data={modelActivity.points} emptyText="Waiting for the model" formatValue={(v) => `${v.toFixed(1)} tok/s`} value={modelActivity.value} window={120} />
				</div>
			</div>

			{#snippet partButtons(name: PartName, actions: string[])}
				{#each actions as a (a)}
					{@const label = { 'open-docker': 'Open Docker', open: 'Open', reset: 'Reset', restart: 'Restart', start: 'Start', stop: 'Stop' }[a] ?? a}
					<Button
						disabled={working !== null}
						onclick={() => control(a === 'open-docker' ? 'docker' : name, a as PartAction, `${label} ${name === 'store' ? 'the chat store' : name === 'model' ? 'the chat model' : name === 'traces' ? 'Phoenix' : 'the sandbox'}`)}
						size="sm"
						variant={a === 'stop' ? 'ghost' : 'secondary'}
					>
						{working === `${a === 'open-docker' ? 'docker' : name}:${a}` ? '...' : label}
					</Button>
				{/each}
			{/snippet}

			<div class={grid}>
				<HomeRow icon={CpuIcon} open={open === 'configure'} status={!systems ? { text: 'Checking...' } : systems.model.running ? { text: modelActivity.busy ? 'Answering' : 'Running', tone: 'good' } : { text: 'Stopped', tone: 'bad' }} subtitle={serverConfig ? `Qwen · ${Number(serverConfig.config.CONTEXT) / 1024}K context · KV ${serverConfig.config.CACHE_TYPE} · :8123` : 'Qwen on llama-server :8123. It also serves this page.'} testid="model-row" title="Chat model">
					{#snippet actions()}
						{@render partButtons('model', systems?.model.actions ?? [])}

						{#if systems?.desktop}<Button onclick={() => openConfigure()} size="sm" variant="ghost">Configure</Button>{/if}
					{/snippet}

					{#snippet detail()}
						{#if draft}
							<div class="space-y-3" data-testid="model-config">
								<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
									{#each CONFIG_FIELDS as field (field.key)}
										<label class="flex flex-col gap-1 text-caption text-muted-foreground">
											<span>{field.label}</span>

											{#if serverConfig?.choices[field.key]}
												<select bind:value={draft[field.key]} class="rounded-lg border bg-background px-2 py-1.5 text-body-sm text-foreground" name={field.key}>
													{#each serverConfig.choices[field.key] ?? [] as choice (choice)}<option value={choice}>{field.show ? field.show(choice) : choice}</option>{/each}
												</select>
											{:else}
												<input bind:value={draft[field.key]} class="rounded-lg border bg-background px-2 py-1.5 text-body-sm text-foreground" inputmode="numeric" name={field.key} />
											{/if}

											<span class="text-caption-sm">{field.help}</span>
										</label>
									{/each}
								</div>

								<div class="flex flex-wrap gap-2">
									<Button disabled={working !== null} onclick={() => saveConfig(true)} size="sm">Save and restart the model</Button>

									<Button disabled={working !== null} onclick={() => saveConfig(false)} size="sm" variant="secondary">Save (applies at the next start)</Button>

									<Button onclick={() => (open = null)} size="sm" variant="ghost">Cancel</Button>
								</div>
							</div>
						{/if}
					{/snippet}
				</HomeRow>

				<HomeRow icon={DatabaseIcon} status={!systems ? { text: 'Checking...' } : systems.store.running ? { text: 'Running', tone: 'good' } : { text: 'Stopped', tone: 'bad' }} subtitle="Chats, settings, tasks and jobs (:8124)" title="Chat store">
					{#snippet actions()}{@render partButtons('store', systems?.store.actions ?? [])}{/snippet}
				</HomeRow>

				<HomeRow icon={CubeIcon} status={!systems ? { text: 'Checking...' } : systems.sandbox.running ? { text: 'Running', tone: 'good' } : { text: systems.sandbox.detail ?? 'Stopped' }} subtitle="Where I run commands and the hidden browser" title="Sandbox machine">
					{#snippet actions()}{@render partButtons('sandbox', systems?.sandbox.actions ?? [])}{/snippet}
				</HomeRow>

				<HomeRow icon={PulseIcon} link={systems?.traces.running && systems.traces.url ? { onclick: () => void control('traces', 'open', 'Open Phoenix'), text: systems.traces.url } : undefined} subtitle="See what the app and your jobs did" status={!systems ? { text: 'Checking...' } : systems.traces.running ? { text: 'Running', tone: 'good' } : { text: systems.traces.detail ?? 'Stopped' }} testid="traces-row" title="Traces (Phoenix)">
					{#snippet actions()}{@render partButtons('traces', systems?.traces.actions ?? [])}{/snippet}
				</HomeRow>

				<HomeRow icon={ShieldCheckIcon} status={snap?.approvals === 'ready' ? { text: 'Ready', tone: 'good' } : { text: snap?.approvals === 'needs-desktop' ? 'Needs the desktop app' : snap?.approvals === 'not-set-up' ? 'Not set up' : 'Unknown' }} subtitle="Your signature on scheduled jobs" title="Approvals" />

				<HomeRow icon={FolderOpenIcon} ontoggle={() => sidePanel.show('logs')} subtitle="What the store, the model and the control panel write, read here" title="Logs" />
			</div>

			{#if systems?.controlsMissing}
				<p class="mt-2 rounded-lg bg-muted p-3 text-body-sm" data-testid="controls-missing">The desktop app was opened before these controls existed. Quit it (Cmd+Q) and open it again to start, stop, restart and configure from here. Until then: the Services menu, or <code>./run.sh</code>.</p>
			{:else if systems && !systems.desktop}
				<p class="pt-2 text-caption text-muted-foreground">Starting, stopping and configuring the model and the store works in the desktop app.</p>
			{/if}
		</section>
	{/if}
</div>

<DialogSettingsChat bind:open={settingsOpen} initialSection={settingsSection} onOpenChange={() => { void refresh(); void updatesStore.refresh(); }} />
