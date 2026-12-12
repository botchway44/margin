<script lang="ts">
	/** One scheduled job: its history of runs on the left (a click opens the run as a chat), its instructions, schedule and permissions on the right. */
	import LearnedChanges from '#lib/components/app/memory/LearnedChanges.svelte';
	import ParentChatLink from './ParentChatLink.svelte';
	import InstructionsText from './InstructionsText.svelte';
	import { approve, deny, remove, REPORT_CHOICES, runNow, setReport, stop, togglePaused } from './ScheduledJobActions.ts';
	import ScheduledJobEdit from './ScheduledJobEdit.svelte';
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Switch } from '@ggml-org/llama-ui/ui/switch';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { LIST_ROW_CLASS, LIST_ROW_GUTTER_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { ROUTES } from '#lib/constants/index.ts';
	import { DELETE_JOB_WARNING } from '#lib/constants/scheduled-delete.constants.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { getJob, jobRunsPage, openRunChat } from '#lib/services/schedule.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { wantsEdit } from '#lib/utils/schedule-edit.ts';
	import { jobStatusText, scheduleText } from '#lib/utils/schedule-label.ts';
	import { permissionLines, producedUpdate, runKey, runLabel } from '#lib/utils/schedule-runs.ts';
	import { type JobRow, type RunRow, when } from '#lib/utils/schedule-tool.ts';
	import { resolve } from '$app/paths';
	import RunStatus from './RunStatus.svelte';
	import { isLiveRun } from '#lib/utils/run-status.ts';
	import CircleIcon from 'phosphor-svelte/lib/CircleIcon';
	import { onDestroy, onMount } from 'svelte';

	let { id }: { id: string } = $props();

	let job = $state<JobRow | null>(null);
	// the history comes a page at a time (the store keeps 30); the poll refreshes only the newest page
	const runList = new InfiniteList<RunRow>((cursor) => jobRunsPage(id, cursor), runKey, (run) => run.started);
	const runs = $derived([...runList.items].sort((a, b) => b.started - a.started));
	let missing = $state(false);
	let loadError = $state('');
	let note = $state('');
	let noteIsError = $state(false);
	let busy = $state(false);
	let deleting = $state(false);
	let editing = $state(typeof location !== 'undefined' && wantsEdit(location.hash));
	/** Arrived from Updates because the run behind the update is no longer kept. */
	const fromUpdates = typeof location !== 'undefined' && new URLSearchParams(location.hash.split('?')[1] ?? '').get('from') === 'updates';
	let timer: ReturnType<typeof setTimeout> | undefined;
	const IDLE_POLL_MS = 5000;
	const LIVE_POLL_MS = 2000;

	async function load() {
		try {
			const found = await getJob(id);

			if (!found) {
				missing = true;

				return;
			}

			await runList.refreshHead();

			if (runList.error && !runList.items.length) throw new Error(runList.error);

			job = found; // after the runs, so the page never says "It has not run yet" while they load
			loadError = '';
		} catch (error) {
			loadError = describeError(error);
		}
	}

	onMount(() => {
		void connectorsStore.refresh();
		void load();
		void loop();
	});
	onDestroy(() => {
		gone = true;
		clearTimeout(timer);
	});

	let gone = false;

	/** Every 5 s, every 2 s while a run is going, so History and the Run now button follow the run with no manual refresh. */
	async function loop() {
		if (gone) return;

		await load();
		timer = setTimeout(loop, job?.running || runs.some((run) => isLiveRun(run.status)) ? LIVE_POLL_MS : IDLE_POLL_MS);
	}

	async function act(work: () => Promise<{ message: string; isError: boolean; reload: boolean }>) {
		busy = true;

		const result = await work();

		note = result.message;
		noteIsError = result.isError;
		busy = false;

		if (result.reload) await load();
	}

	async function deleteJob() {
		deleting = false;
		busy = true;

		const result = await remove(job!);

		busy = false;

		if (result.isError) {
			note = result.message;
			noteIsError = true;
		} else {
			await goto(resolve(ROUTES.SCHEDULED));
		}
	}

	/** Denying a task that is waiting discards it, so the page goes back to the list. */
	async function denyJob() {
		busy = true;

		const result = await deny(job!);

		busy = false;

		if (result.isError) {
			note = result.message;
			noteIsError = true;
		} else {
			await goto(resolve(ROUTES.SCHEDULED));
		}
	}

	async function openRun(run: RunRow) {
		try {
			goto(RouterService.chat(await openRunChat(id, runKey(run))));
		} catch (error) {
			note = describeError(error);
			noteIsError = true;
		}
	}

	/** loading -> loaded | error: first load only, the skeleton held a moment, 15 s into the error */
	const gate = createLoadGate(() => ({ count: job ? 1 : 0, failed: loadError !== '', loaded: job !== null }));
	const permissions = $derived(job ? permissionLines(job, connectorsStore.list) : []);
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="scheduled-detail">
	{#if missing}
		<p class="text-body-sm text-muted-foreground">This task is gone. <a class="underline" href={resolve(ROUTES.SCHEDULED)}>Back to Scheduled tasks</a></p>
	{:else if gate.view === 'error'}
		<LoadError onretry={() => gate.retry(load)} testid="scheduled" what="this task" />
	{:else if gate.view === 'loading' || !job}
		<div class="flex flex-col gap-6" data-testid="scheduled-detail-loading">
			<SkeletonBlock class="h-5 w-48" />

			<SkeletonBlock class="h-10 w-2/3" />

			<div class="grid gap-8 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
				<div class="flex flex-col gap-2">
					<SkeletonBlock class="h-6 w-24" />

					<SkeletonRows count={3} gapClass="gap-2" rowClass="h-11" />
				</div>

				<div class="flex flex-col gap-5">
					{#each [0, 1, 2] as n (n)}
						<div class="flex flex-col gap-2">
							<SkeletonBlock class="h-6 w-28" />

							<SkeletonBlock class="h-12 w-full" />
						</div>
					{/each}
				</div>
			</div>
		</div>
	{:else}
		<nav class="text-body-sm text-muted-foreground" data-testid="scheduled-breadcrumb">
			<a class="hover:text-foreground" href={resolve(ROUTES.SCHEDULED)}>Scheduled tasks</a>

			<span aria-hidden="true"> / </span>

			<span class="text-foreground">{job.name}</span>
		</nav>

		<div class="flex flex-wrap items-start justify-between gap-3">
			<div class="min-w-0">
				<h1 class="font-serif text-display font-normal tracking-tight break-words">{job.name}</h1>

				<p class="text-body-sm text-muted-foreground" data-testid="detail-status">{jobStatusText(job, when)}</p>

				<ParentChatLink class="text-body-sm text-muted-foreground" parent={job.parent} prefix="Scheduled from" project={job.parentProject} title={job.parentTitle} />
			</div>

			<div class="flex items-center gap-4">
				{#if job.approved}
					<label class="flex items-center gap-2 text-body-sm">
						Paused

						<Switch checked={!job.enabled} data-testid="paused-toggle" disabled={busy} onCheckedChange={() => act(() => togglePaused(job!))} />
					</label>

					<ActionButton busy={job.running} busyLabel="Running..." data-testid="run-now" disabled={busy || job.running} onclick={() => act(() => runNow(job!))} size="default" title={job.running ? 'It is running now. Stop it first, or wait for it to finish.' : undefined} variant="outline" verb="Run now" />

					{#if job.running}
						<ActionButton disabled={busy} onclick={() => act(() => stop(job!))} size="default" variant="outline" verb="Stop" />
					{/if}
				{:else}
					<Button data-testid="detail-approve" disabled={busy} onclick={() => act(() => approve(job!))}>Approve...</Button>

					<Button data-testid="detail-deny" disabled={busy} onclick={denyJob} variant="outline">Deny</Button>
				{/if}

				<ActionButton data-testid="edit-job" disabled={busy} onclick={() => (editing = true)} size="default" variant="outline" verb="Edit" />

				{#if !job.system}<ActionButton class="text-destructive" data-testid="delete-job" disabled={busy} onclick={() => (deleting = true)} size="default" variant="outline" verb="Delete" />{/if}
			</div>
		</div>

		{#if fromUpdates}<p class="text-body-sm text-muted-foreground" data-testid="from-updates-note">That run is no longer kept, so here is the task.</p>{/if}

		{#if note}<p class="text-body-sm {noteIsError ? 'text-destructive' : 'text-muted-foreground'}">{note}</p>{/if}

		{#if job.system === 'consolidate'}
			<section data-testid="job-learned">
				<h2 class="mb-2 text-title">What changed</h2>

				<LearnedChanges from="scheduled" />
			</section>
		{/if}

		<div class="grid gap-8 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
			<section data-testid="history">
				<h2 class="mb-2 text-title">History</h2>

				{#if runs.length === 0}
					<p class="text-body-sm text-muted-foreground">It has not run yet.</p>
				{/if}

				<ul class="flex flex-col">
					{#each runs as run (runKey(run))}
						<li class="border-b border-border">
							<button class="flex items-center gap-2 text-left text-body-sm {LIST_ROW_GUTTER_CLASS} {LIST_ROW_CLASS} w-[calc(100%+1.5rem)]" data-testid="history-run" onclick={() => openRun(run)} type="button">
								<span class="min-w-0 flex-1 truncate">{runLabel(run)}</span>

								<RunStatus status={run.status} testid="history-run-status" />

								{#if producedUpdate(run, job)}
									<CircleIcon aria-label="Produced an update" class="shrink-0 text-primary" size={10} weight="fill" />
								{/if}
							</button>
						</li>
					{/each}
				</ul>

				<InfiniteSentinel list={runList} rowClass="h-11" rows={2} testid="history" />
			</section>

			<section class="flex min-w-0 flex-col gap-5" data-testid="job-info">
				<div>
					<h2 class="mb-1 text-title">Instructions</h2>

					<InstructionsText testid="job-instructions" text={job.prompt} />
				</div>

				<div>
					<h2 class="mb-1 text-title">Repeats</h2>

					<p class="text-body-sm text-muted-foreground" data-testid="detail-schedule">{scheduleText(job.schedule)}</p>
				</div>

				<div>
					<h2 class="mb-1 text-title">Notifications</h2>

					<select
						aria-label="When this task tells you"
						class="w-full rounded-lg border border-border bg-background px-3 py-2 text-body-sm"
						data-testid="report-select"
						disabled={busy}
						onchange={(event) => act(() => setReport(job!, event.currentTarget.value))}
						value={job.report ?? 'always'}
					>
						{#each REPORT_CHOICES as choice (choice.value)}
							<option value={choice.value}>{choice.label}</option>
						{/each}
					</select>
				</div>

				{#if job.lastRun}
					<div>
						<h2 class="mb-1 text-title">Last run</h2>

						<p class="text-body-sm text-muted-foreground" data-testid="last-run">{when(job.lastRun)}: {job.lastStatus}. {job.runs} run{job.runs === 1 ? '' : 's'} in all.</p>
					</div>
				{/if}

				<div>
					<h2 class="mb-1 text-title">Permissions</h2>

					<ul class="flex flex-col gap-1 text-body-sm text-muted-foreground">
						{#each permissions as line (line)}<li>{line}</li>{/each}
					</ul>
				</div>
			</section>
		</div>
	{/if}
</div>

{#if job}
	<ScheduledJobEdit bind:open={editing} {job} onsaved={(_saved, kind) => { note = kind === 'approval' ? 'Saved. This task waits for your approval before it runs again.' : 'Saved.'; noteIsError = false; void load(); }} />
{/if}

<AlertDialog.Root onOpenChange={(value) => (deleting = value)} open={deleting}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete "{job?.name}"?</AlertDialog.Title>

			<AlertDialog.Description>{DELETE_JOB_WARNING}</AlertDialog.Description>
		</AlertDialog.Header>

		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>

			<AlertDialog.Action onclick={deleteJob}>Delete</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
