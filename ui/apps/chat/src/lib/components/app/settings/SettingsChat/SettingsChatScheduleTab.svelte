<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import {
		approveJob,
		deleteJob,
		setJobReport,
		jobRuns,
		listJobs,
		runJob,
		setJobEnabled,
		stopJob
	} from '#lib/services/schedule.service.ts';
	import { jobState, when, type JobRow, type RunRow } from '#lib/utils/schedule-tool.ts';
	import { signedInMark } from '#lib/utils/schedule-label.ts';
	import { onDestroy, onMount } from 'svelte';
	import { fade } from 'svelte/transition';

	interface Props {
		/** Drawn inside the phone's settings sheet. */
		inset?: boolean;
	}

	let { inset = false }: Props = $props();

	let jobs = $state<(JobRow & { lastRuns?: RunRow[] })[] | null>(null);
	let loadError = $state('');
	let message = $state('');
	let messageIsError = $state(false);
	let busy = $state(false);
	let confirmDelete = $state<string | null>(null);
	let open = $state<string | null>(null);
	let runs = $state<RunRow[]>([]);
	let timer: ReturnType<typeof setInterval> | undefined;

	const waiting = $derived((jobs ?? []).filter((j) => !j.approved));

	async function load() {
		try {
			jobs = await listJobs();
			loadError = '';

			if (open) runs = await jobRuns(open);
		} catch (error) {
			loadError = error instanceof Error ? error.message : String(error);
		}
	}

	onMount(() => {
		load();
		timer = setInterval(load, 5000);
	});
	onDestroy(() => clearInterval(timer));

	async function act(work: () => Promise<unknown>, done: string) {
		busy = true;
		try {
			await work();
			message = done;
			messageIsError = false;
			await load();
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
			messageIsError = true;
		} finally {
			busy = false;
		}
	}

	async function approve(job: JobRow) {
		busy = true;
		try {
			const result = await approveJob(job.id);

			message = result.ok ? `Approved "${job.name}".` : result.cancelled ? 'Not approved.' : (result.error ?? 'Not approved.');
			messageIsError = !result.ok && !result.cancelled;
			await load();
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
			messageIsError = true;
		} finally {
			busy = false;
		}
	}

	const REPORTS = [
		{ label: 'Tell me after every run', value: 'always' },
		{ label: 'Only when it sees something', value: 'when_noticed' },
		{ label: 'Never tell me (except problems)', value: 'never' }
	];

	async function toggleReports(id: string) {
		open = open === id ? null : id;
		runs = open ? await jobRuns(open).catch(() => []) : [];
	}
</script>

<div in:fade={{ duration: 150 }} class={inset ? 'space-y-4 px-4 py-3' : 'space-y-4'}>
	<div>
		<h3 class="text-heading">Scheduled tasks</h3>

		<p class="text-body-sm text-muted-foreground">
			Jobs the assistant runs for you. Nothing runs until you approve it.
		</p>
	</div>

	{#if loadError}
		<p class="text-body-sm text-destructive">Cannot reach the chat store: {loadError}</p>
	{:else if jobs === null}
		<p class="text-body-sm text-muted-foreground">Loading...</p>
	{:else}
		{#if waiting.length}
			<p class="rounded-lg border border-amber-500 p-3 text-body-sm">
				{waiting.length === 1 ? '1 job needs' : `${waiting.length} jobs need`} your approval.
			</p>
		{/if}

		{#if jobs.length === 0}
			<p class="text-body-sm text-muted-foreground">None yet. Ask in a chat, e.g. "every morning at 9, summarise the news".</p>
		{/if}

		{#each jobs as job (job.id)}
			<div class="space-y-2 rounded-lg border p-3 {job.approved ? 'border-border' : 'border-amber-500'}">
				<div class="flex flex-wrap items-baseline justify-between gap-2">
					<span class="text-body-sm font-medium">{job.name}</span>

					<span class="text-caption {job.approved && job.enabled ? 'text-primary' : 'text-muted-foreground'}">
						{job.running
							? 'running now'
							: !job.approved
								? 'waiting for approval'
								: job.pausedByFailure
									? 'paused: it failed 3 times in a row'
									: !job.enabled
										? 'paused'
										: 'active'}
					</span>
				</div>

				<p class="font-mono text-caption text-muted-foreground">
					{job.schedule}{job.approved && job.enabled && job.nextRun
						? ` · next ${when(job.nextRun)}`
						: ''}{signedInMark(job)}
				</p>

				<p class="whitespace-pre-wrap rounded bg-muted p-2 text-caption">{job.prompt}</p>

				<label class="flex items-center gap-2 text-caption text-muted-foreground">
					Updates:

					<select
						class="rounded border bg-background px-1 py-0.5"
						disabled={busy}
						onchange={(event) => act(() => setJobReport(job.id, event.currentTarget.value), 'Saved.')}
						value={job.report ?? 'always'}
					>
						{#each REPORTS as option (option.value)}
							<option value={option.value}>{option.label}</option>
						{/each}
					</select>
				</label>

				{#if job.lastRun}
					<p class="text-caption text-muted-foreground">
						Last run {when(job.lastRun)}: {job.lastStatus}. {job.runs} run{job.runs === 1 ? '' : 's'} in
						all.
					</p>
				{/if}

				<div class="flex flex-wrap gap-2">
					{#if !job.approved}
						<Button disabled={busy} onclick={() => approve(job)}>Approve...</Button>
					{:else}
						<Button
							variant="outline"
							disabled={busy || job.running}
							onclick={() => act(() => runJob(job.id), 'Started. It takes a while: the report appears under Reports.')}
						>
							Run now
						</Button>

						{#if job.running}
							<Button variant="outline" disabled={busy} onclick={() => act(() => stopJob(job.id), 'Stopping.')}>
								Stop
							</Button>
						{/if}

						<Button
							variant="outline"
							disabled={busy}
							onclick={() =>
								job.pausedByFailure
									? approve(job)
									: act(() => setJobEnabled(job.id, !job.enabled), job.enabled ? 'Paused.' : 'Resumed.')}
						>
							{job.enabled ? 'Pause' : 'Resume'}
						</Button>
					{/if}

					<Button variant="outline" onclick={() => toggleReports(job.id)}>
						{open === job.id ? 'Hide reports' : 'Reports'}
					</Button>

					{#if confirmDelete === job.id}
						<Button
							variant="destructive"
							disabled={busy}
							onclick={() => {
								confirmDelete = null;
								act(() => deleteJob(job.id), 'Deleted.');
							}}
						>
							Yes, delete it
						</Button>

						<Button variant="outline" onclick={() => (confirmDelete = null)}>Cancel</Button>
					{:else}
						<Button variant="outline" disabled={busy} onclick={() => (confirmDelete = job.id)}>Delete</Button>
					{/if}
				</div>

				{#if open === job.id}
					<div class="space-y-2 border-t pt-2">
						{#if runs.length === 0}
							<p class="text-caption text-muted-foreground">It has not run yet.</p>
						{/if}

						{#each runs as run (run.started)}
							<div class="space-y-1">
								<p class="text-caption font-medium">
									{when(run.started)}: {run.status} ({run.trigger}, {Math.max(0, Math.round(run.finished - run.started))}s)
								</p>

								<p class="whitespace-pre-wrap text-body-sm">{run.answer || run.error || '(no report)'}</p>

								{#if run.steps?.length}
									<details class="text-caption text-muted-foreground">
										<summary class="cursor-pointer">{run.steps.length} tool calls</summary>

										{#each run.steps as step, i (i)}
											<p class="font-mono">
												{step.ok ? '✓' : '✗'} {step.tool} {step.args ?? ''}
											</p>
										{/each}
									</details>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{/each}

		{#if message}
			<p class="text-body-sm {messageIsError ? 'text-destructive' : 'text-muted-foreground'}">{message}</p>
		{/if}
	{/if}
</div>
