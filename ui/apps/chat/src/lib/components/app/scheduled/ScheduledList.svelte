<script lang="ts">
	import { describeError } from '#lib/services/store-error.ts';
	/** Scheduled tasks: one card per job. Run now, pause and delete are on each card's menu; approving is on the card too. */
	import { approve, deny, remove, runNow, togglePaused } from './ScheduledJobActions.ts';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { ROUTES } from '#lib/constants/index.ts';
	import { DELETE_JOB_WARNING } from '#lib/constants/scheduled-delete.constants.ts';
	import { listJobsOrRecoverable, rebuildJobs } from '#lib/services/schedule.service.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import { goto } from '#lib/utils/navigation.ts';
	import { jobDescription, jobStatusText, scheduleText } from '#lib/utils/schedule-label.ts';
	import { type JobRow, when } from '#lib/utils/schedule-tool.ts';
	import ClockIcon from 'phosphor-svelte/lib/ClockIcon';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
	import { resolve } from '$app/paths';
	import { onDestroy, onMount } from 'svelte';

	let jobs = $state<JobRow[] | null>(null);
	let recoverable = $state(0);
	let loadError = $state('');
	let note = $state('');
	let noteIsError = $state(false);
	let searching = $state(false);
	let search = $state('');
	let busy = $state(false);
	let deleting = $state<JobRow | null>(null);
	let denying = $state<JobRow | null>(null);
	let timer: ReturnType<typeof setInterval> | undefined;

	/** loading -> loaded | empty | error: first load only, the skeleton held a moment, 15 s into the error */
	const gate = createLoadGate(() => ({ count: jobs?.length ?? 0, failed: loadError !== '', loaded: jobs !== null }));
	const view = $derived(gate.view);
	// opened from a chat's "Scheduled from this chat" line: only the jobs that chat made
	const fromChat = typeof location !== 'undefined' ? new URLSearchParams(location.hash.split('?')[1] ?? '').get('chat') : null;
	const shown = $derived((jobs ?? []).filter((job) => job.name.toLowerCase().includes(search.trim().toLowerCase()) && (!fromChat || job.parent === fromChat)));

	async function load() {
		try {
			const answer = await listJobsOrRecoverable();

			jobs = answer.jobs;
			recoverable = answer.recoverable;
			loadError = '';
		} catch (error) {
			loadError = describeError(error);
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

	/** the one status chip of a row: short words on the chip, the full state (next run time) in its tooltip */
	function rowStatus(job: JobRow) {
		const hint = jobStatusText(job, when);

		if (job.running) return { hint, text: 'Running', tone: 'good' as const };

		if (!job.approved) return { hint, text: 'Needs your approval', tone: 'attention' as const };

		if (job.pausedByFailure) return { hint, text: 'Failed 3 times', tone: 'bad' as const };

		if (!job.enabled) return { hint, text: 'Paused' };

		return job.nextRun ? { hint, text: 'Active', tone: 'good' as const } : { hint, text: 'Finished' };
	}

	/** jobs.json was lost but the job folders are there: put the jobs back. A job keeps the approval it had; one whose text was edited by hand needs approving again. */
	async function restore() {
		busy = true;

		try {
			const outcome = await rebuildJobs();
			const skipped = outcome.skipped.map((item) => `${item.path} (${item.reason})`);

			const again = outcome.restored.filter((item) => !item.approved).length;

			note = `Restored ${outcome.restored.length} scheduled ${outcome.restored.length === 1 ? 'task' : 'tasks'}.${again ? ` ${again === 1 ? 'One needs' : `${again} need`} your approval again before ${again === 1 ? 'it runs' : 'they run'}: re-approve ${again === 1 ? 'it' : 'them'} in the list.` : ''}${skipped.length ? ` Skipped: ${skipped.join('; ')}.` : ''}`;
			noteIsError = skipped.length > 0 && outcome.restored.length === 0;
			await load();
		} catch (error) {
			note = `Could not restore: ${describeError(error)}`;
			noteIsError = true;
		}

		busy = false;
	}

	const open = (job: JobRow) => goto(`${resolve(ROUTES.SCHEDULED)}/${job.id}`);
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="scheduled-page">
	<div class="flex items-center justify-between gap-3">
		<h1 class="font-serif text-display font-normal tracking-tight">Scheduled tasks</h1>

		<Button aria-label="Search scheduled tasks" onclick={() => (searching = !searching)} size="icon" variant="ghost">
			<MagnifyingGlassIcon size={18} />
		</Button>
	</div>

	{#if searching}
		<label class="flex items-center gap-2 rounded-lg bg-muted px-3 py-2">
			<MagnifyingGlassIcon class="text-muted-foreground" size={16} />

			<input bind:value={search} class="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-sm shadow-none ring-0 outline-none focus:ring-0" data-testid="scheduled-search" placeholder="Search by name" />
		</label>
	{/if}

	{#if view === 'error'}
		<LoadError onretry={() => gate.retry(load)} testid="scheduled" what="the scheduled tasks" />
	{:else if view === 'loading'}
		<div aria-busy="true" data-testid="scheduled-loading"><SkeletonRows count={3} gapClass="gap-0" rowClass="h-[7.06rem] rounded-none border-b border-border max-md:h-[8.81rem]" /></div>
	{:else if view === 'empty'}
		{#if recoverable > 0}
			<div class="flex flex-col items-start gap-3" data-count={recoverable} data-testid="scheduled-restore">
				<p class="text-body-sm text-muted-foreground">The list is empty, but {recoverable === 1 ? '1 scheduled task was' : `${recoverable} scheduled tasks were`} found in {recoverable === 1 ? 'its' : 'their'} folder{recoverable === 1 ? '' : 's'}. Restoring brings {recoverable === 1 ? 'it' : 'them'} back. {recoverable === 1 ? 'It keeps' : 'They keep'} the approval you last gave only if nothing about {recoverable === 1 ? 'it' : 'them'} has changed since; otherwise you approve again.</p>

				<Button class="max-md:min-h-11" data-testid="scheduled-restore-button" disabled={busy} onclick={restore}>Restore {recoverable === 1 ? 'it' : 'them'}</Button>
			</div>
		{:else}
			<p class="text-body-sm text-muted-foreground" data-testid="scheduled-empty">No scheduled tasks yet. Ask the model in a chat to set one up.</p>
		{/if}
	{:else if shown.length === 0}
		<p class="text-body-sm text-muted-foreground">Nothing matches "{search}".</p>
	{:else}
		<div class="flex w-full flex-col" data-testid="scheduled-list">
			{#each shown as job (job.id)}
				<HomeRow data={{ 'data-job': job.id, 'data-parent': job.parent ?? '' }} icon={ClockIcon} onopen={() => open(job)} status={rowStatus(job)} subtitle={`${scheduleText(job.schedule)}${job.parent ? ` · From ${job.parentTitle || 'a chat that was deleted'}` : ''} · ${jobDescription(job.prompt)}`} testid="scheduled-card" title={job.name}>
					{#snippet trailing()}
						<DropdownMenu.Root>
							<DropdownMenu.Trigger aria-label="Actions for {job.name}" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="scheduled-menu">
								<DotsThreeIcon size={20} weight="bold" />
							</DropdownMenu.Trigger>

							<DropdownMenu.Content align="end" class="min-w-40">
								{#if job.approved}
									<DropdownMenu.Item disabled={busy || job.running} onclick={() => act(() => runNow(job))}>Run now</DropdownMenu.Item>

									<DropdownMenu.Item disabled={busy} onclick={() => act(() => togglePaused(job))}>{job.enabled ? 'Pause' : 'Resume'}</DropdownMenu.Item>
								{:else}
									<DropdownMenu.Item disabled={busy} onclick={() => act(() => approve(job))}>Approve...</DropdownMenu.Item>
								{/if}

								<DropdownMenu.Item data-testid="scheduled-edit" onclick={() => goto(`${resolve(ROUTES.SCHEDULED)}/${job.id}?edit=1`)}>Edit</DropdownMenu.Item>

								{#if !job.system}<DropdownMenu.Item class="text-destructive" onclick={() => (deleting = job)}>Delete</DropdownMenu.Item>{/if}
							</DropdownMenu.Content>
						</DropdownMenu.Root>
					{/snippet}

					{#snippet below()}
						{#if !job.approved}
							<div class="flex gap-2 pb-2">
								<Button disabled={busy} onclick={() => act(() => approve(job))} size="sm" data-testid="scheduled-approve">Approve</Button>

								<Button disabled={busy} onclick={() => (denying = job)} size="sm" variant="outline" data-testid="scheduled-deny">Deny</Button>
							</div>
						{/if}
					{/snippet}
				</HomeRow>
			{/each}
		</div>
	{/if}

	{#if note}<p class="text-body-sm {noteIsError ? 'text-destructive' : 'text-muted-foreground'}">{note}</p>{/if}
</div>

<AlertDialog.Root open={deleting !== null} onOpenChange={(value) => { if (!value) deleting = null; }}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete "{deleting?.name}"?</AlertDialog.Title>

			<AlertDialog.Description>{DELETE_JOB_WARNING}</AlertDialog.Description>
		</AlertDialog.Header>

		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>

			<AlertDialog.Action
				onclick={() => {
					const job = deleting;

					deleting = null;

					if (job) void act(() => remove(job));
				}}
			>
				Delete
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root open={denying !== null} onOpenChange={(value) => { if (!value) denying = null; }}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Deny "{denying?.name}"?</AlertDialog.Title>

			<AlertDialog.Description>It has not run yet. The proposed task is discarded.</AlertDialog.Description>
		</AlertDialog.Header>

		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>

			<AlertDialog.Action
				onclick={() => {
					const job = denying;

					denying = null;

					if (job) void act(() => deny(job));
				}}
			>
				Deny
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
