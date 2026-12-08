<script lang="ts">
	import { describeError } from '#lib/services/store-error.ts';
	/** Scheduled tasks: one card per job. Run now, pause and delete are on each card's menu; approving is on the card too. */
	import { approve, deny, remove, runNow, togglePaused } from './ScheduledJobActions.ts';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { ROUTES } from '#lib/constants/index.ts';
	import { listJobs } from '#lib/services/schedule.service.ts';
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
	const shown = $derived((jobs ?? []).filter((job) => job.name.toLowerCase().includes(search.trim().toLowerCase())));

	async function load() {
		try {
			jobs = await listJobs();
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
		<div class="flex w-full flex-col gap-3" data-testid="scheduled-loading">
			{#each [0, 1, 2] as n (n)}
				<div class="flex h-[10.5rem] w-full flex-col gap-2 rounded-2xl border border-border bg-card p-4 max-md:h-[11.75rem]">
					<SkeletonBlock class="h-6 w-1/2" />

					<SkeletonBlock class="h-10 w-full" />

					<SkeletonBlock class="h-4 w-2/3" />

					<SkeletonBlock class="mt-auto h-8 w-1/4" />
				</div>
			{/each}
		</div>
	{:else if view === 'empty'}
		<p class="text-body-sm text-muted-foreground" data-testid="scheduled-empty">No scheduled tasks yet. Ask the model in a chat to set one up.</p>
	{:else if shown.length === 0}
		<p class="text-body-sm text-muted-foreground">Nothing matches "{search}".</p>
	{:else}
		<div class="flex w-full flex-col gap-3">
			{#each shown as job (job.id)}
				<div class="relative flex w-full min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-4" data-testid="scheduled-card" data-job={job.id}>
					<div class="flex items-start justify-between gap-2">
						<button class="min-w-0 flex-1 text-left" onclick={() => open(job)} type="button">
							<span class="block truncate text-body font-medium">{job.name}</span>

							<span class="mt-1 line-clamp-2 text-body-sm text-muted-foreground" data-testid="scheduled-description">{jobDescription(job.prompt)}</span>
						</button>

						<DropdownMenu.Root>
							<DropdownMenu.Trigger aria-label="Actions for {job.name}" class="-mr-1 -mt-1 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="scheduled-menu">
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
					</div>

					<div class="mt-auto flex flex-col gap-0.5 text-caption text-muted-foreground">
						<span class="flex items-center gap-1.5 {job.approved ? '' : 'text-foreground'}" data-testid="scheduled-status">
							<ClockIcon size={14} />

							{jobStatusText(job, when)}
						</span>

						<span data-testid="scheduled-schedule">{scheduleText(job.schedule)}</span>
					</div>

					{#if !job.approved}
						<div class="mt-1 flex gap-2">
							<Button disabled={busy} onclick={() => act(() => approve(job))} size="sm" data-testid="scheduled-approve">Approve</Button>

							<Button disabled={busy} onclick={() => (denying = job)} size="sm" variant="outline" data-testid="scheduled-deny">Deny</Button>
						</div>
					{/if}
				</div>
			{/each}
		</div>
	{/if}

	{#if note}<p class="text-body-sm {noteIsError ? 'text-destructive' : 'text-muted-foreground'}">{note}</p>{/if}
</div>

<AlertDialog.Root open={deleting !== null} onOpenChange={(value) => { if (!value) deleting = null; }}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete "{deleting?.name}"?</AlertDialog.Title>

			<AlertDialog.Description>The task and its saved runs are removed. This cannot be undone.</AlertDialog.Description>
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
