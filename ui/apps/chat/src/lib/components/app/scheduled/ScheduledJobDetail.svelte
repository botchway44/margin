<script lang="ts">
	/** One scheduled job: its history of runs on the left (a click opens the run as a chat), its instructions, schedule and permissions on the right. */
	import { approve, runNow, togglePaused } from './ScheduledJobActions.ts';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Switch } from '@ggml-org/llama-ui/ui/switch';
	import { ROUTES } from '#lib/constants/index.ts';
	import { allJobRuns, getJob, openRunChat } from '#lib/services/schedule.service.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { jobStatusText, scheduleText } from '#lib/utils/schedule-label.ts';
	import { permissionLines, producedUpdate, runKey, runLabel } from '#lib/utils/schedule-runs.ts';
	import { type JobRow, type RunRow, when } from '#lib/utils/schedule-tool.ts';
	import CircleIcon from 'phosphor-svelte/lib/CircleIcon';
	import { resolve } from '$app/paths';
	import { onDestroy, onMount } from 'svelte';

	let { id }: { id: string } = $props();

	let job = $state<JobRow | null>(null);
	let runs = $state<RunRow[]>([]);
	let missing = $state(false);
	let loadError = $state('');
	let note = $state('');
	let noteIsError = $state(false);
	let busy = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;

	async function load() {
		try {
			const found = await getJob(id);

			if (!found) {
				missing = true;

				return;
			}

			job = found;
			runs = (await allJobRuns(id)).sort((a, b) => b.started - a.started);
			loadError = '';
		} catch (error) {
			loadError = error instanceof Error ? error.message : String(error);
		}
	}

	onMount(() => {
		void load();
		timer = setInterval(load, 5000);
	});
	onDestroy(() => clearInterval(timer));

	async function act(work: () => Promise<{ message: string; isError: boolean; reload: boolean }>) {
		busy = true;

		const result = await work();

		note = result.message;
		noteIsError = result.isError;
		busy = false;

		if (result.reload) await load();
	}

	async function openRun(run: RunRow) {
		try {
			goto(RouterService.chat(await openRunChat(id, runKey(run))));
		} catch (error) {
			note = error instanceof Error ? error.message : String(error);
			noteIsError = true;
		}
	}

	const permissions = $derived(job ? permissionLines(job) : []);
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="scheduled-detail">
	{#if missing}
		<p class="text-body-sm text-muted-foreground">This task is gone. <a class="underline" href={resolve(ROUTES.SCHEDULED)}>Back to Scheduled tasks</a></p>
	{:else if loadError}
		<p class="text-body-sm text-destructive">Cannot reach the chat store: {loadError}</p>
	{:else if !job}
		<p class="text-body-sm text-muted-foreground">Loading...</p>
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
			</div>

			<div class="flex items-center gap-4">
				{#if job.approved}
					<label class="flex items-center gap-2 text-body-sm">
						Paused

						<Switch checked={!job.enabled} data-testid="paused-toggle" disabled={busy} onCheckedChange={() => act(() => togglePaused(job!))} />
					</label>

					<Button disabled={busy || job.running} onclick={() => act(() => runNow(job!))} variant="outline">Run now</Button>
				{:else}
					<Button disabled={busy} onclick={() => act(() => approve(job!))}>Approve...</Button>
				{/if}
			</div>
		</div>

		{#if note}<p class="text-body-sm {noteIsError ? 'text-destructive' : 'text-muted-foreground'}">{note}</p>{/if}

		<div class="grid gap-8 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
			<section data-testid="history">
				<h2 class="mb-2 text-title">History</h2>

				{#if runs.length === 0}
					<p class="text-body-sm text-muted-foreground">It has not run yet.</p>
				{/if}

				<ul class="flex flex-col">
					{#each runs as run (runKey(run))}
						<li class="border-b border-border">
							<button class="flex min-h-11 w-full items-center gap-2 py-2 text-left text-body-sm hover:text-foreground" data-testid="history-run" onclick={() => openRun(run)} type="button">
								<span class="min-w-0 flex-1 truncate">{runLabel(run)}</span>

								{#if run.status !== 'ok' && run.status !== 'stopped'}
									<span class="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-caption text-amber-600 dark:text-amber-400">Failed</span>
								{:else if producedUpdate(run, job)}
									<CircleIcon aria-label="Produced an update" class="shrink-0 text-primary" size={10} weight="fill" />
								{/if}
							</button>
						</li>
					{/each}
				</ul>
			</section>

			<section class="flex min-w-0 flex-col gap-5" data-testid="job-info">
				<div>
					<h2 class="mb-1 text-title">Instructions</h2>

					<p class="whitespace-pre-wrap text-body-sm break-words text-muted-foreground">{job.prompt}</p>
				</div>

				<div>
					<h2 class="mb-1 text-title">Repeats</h2>

					<p class="text-body-sm text-muted-foreground">{scheduleText(job.schedule)}</p>
				</div>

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
