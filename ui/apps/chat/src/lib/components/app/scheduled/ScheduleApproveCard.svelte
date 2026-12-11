<script lang="ts">
	import InstructionsText from './InstructionsText.svelte';
	import { deny as denyJob } from './ScheduledJobActions.ts';
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	/**
	 * Under a schedule_create call: the job as the chat store holds it (fetched by the id the store made, never taken
	 * from the model's text), with Approve and Deny (Deny discards the job: it never ran). Approve is the same native confirmation and signature as in
	 * Settings (window.desktop.schedule); the model has no way to press it. Outside the desktop app it only says so.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ROUTES } from '#lib/constants/index.ts';
	import { approveJob, getJob } from '#lib/services/schedule.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
	import { accessLines } from '#lib/utils/connectors.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { approveCardState, jobIdFromResult } from '#lib/utils/schedule-approve.ts';
	import { jobDescription, scheduleText } from '#lib/utils/schedule-label.ts';
	import { type JobRow, when } from '#lib/utils/schedule-tool.ts';
	import { resolve } from '$app/paths';
	import ClockIcon from 'phosphor-svelte/lib/ClockIcon';
	import { onMount } from 'svelte';

	let { result }: { result: string | undefined } = $props();

	const id = $derived(jobIdFromResult(result));
	const hasBridge = typeof window !== 'undefined' && Boolean(window.desktop?.schedule);

	let job = $state<JobRow | null>(null);
	let denied = $state(false);
	let confirming = $state(false);
	let busy = $state(false);
	let note = $state('');
	let showFull = $state(false);
	let noteIsInfo = $state(false);

	async function load() {
		if (!id) return;

		try {
			job = await getJob(id);
		} catch {
			job = null;
		}
	}

	onMount(() => {
		void load();
		void connectorsStore.refresh();
	});

	const access = $derived(job ? accessLines(job.access, connectorsStore.list) : []);

	const cardState = $derived(approveCardState(job, hasBridge));

	async function approve() {
		if (!job) return;

		busy = true;

		const outcome = await approveJob(job.id).catch((error: unknown) => ({ cancelled: false, error: describeError(error), keyChanged: false, ok: false, readFirst: false }));

		if (outcome.readFirst) showFull = true;

		note = outcome.ok ? '' : outcome.cancelled && !outcome.keyChanged ? 'Not approved.' : (outcome.error ?? 'Not approved.');
		noteIsInfo = outcome.readFirst === true;
		busy = false;
		await load();
	}

	/** The job never ran, so denying it removes it. */
	async function deny() {
		if (!job) return;

		confirming = false;
		busy = true;

		const result = await denyJob(job);

		if (result.isError) note = result.message;
		else denied = true;

		busy = false;
	}
</script>

{#if id && job && cardState !== 'gone' && !denied}
	<div class="my-2 flex flex-col gap-2 rounded-2xl border border-border bg-card p-4" data-state={cardState} data-testid="approve-card">
		<div class="flex items-center gap-2 text-body font-medium">
			<ClockIcon size={16} />

			<span class="min-w-0 truncate">{job.name}</span>
		</div>

		{#if showFull}
			<InstructionsText testid="approve-card-instructions" text={job.prompt} />
		{:else}
			<p class="line-clamp-2 text-body-sm text-muted-foreground" data-testid="approve-card-description">{jobDescription(job.prompt)}</p>

			<button class="min-h-11 self-start text-body-sm underline underline-offset-2 md:min-h-0" data-testid="approve-card-show-full" onclick={() => (showFull = true)} type="button">Show full instructions</button>
		{/if}

		<p class="text-body-sm text-muted-foreground" data-testid="approve-card-schedule">{scheduleText(job.schedule)}</p>

		{#if access.length}
			<p class="text-caption text-muted-foreground" data-testid="approve-card-access">May use: {access.join('; ')}</p>
		{/if}

		{#if cardState === 'approved'}
			<p class="text-body-sm" data-testid="approve-card-approved">
				Approved.{job.nextRun ? ` First run at ${when(job.nextRun)}.` : ''}

				<a class="underline underline-offset-2" href="{resolve(ROUTES.SCHEDULED)}/{job.id}" onclick={(event) => { event.preventDefault(); goto(`${resolve(ROUTES.SCHEDULED)}/${job!.id}`); }}>Open its page</a>
			</p>
		{:else if cardState === 'approve'}
			<div class="flex gap-2">
				<Button disabled={busy} onclick={approve} size="sm">Approve</Button>

				<Button disabled={busy} onclick={() => (confirming = true)} size="sm" variant="outline">Deny</Button>
			</div>
		{:else}
			<p class="text-body-sm text-muted-foreground" data-testid="approve-card-desktop-only">Approve it in Margin's desktop app.</p>
		{/if}

		{#if note}<p class="text-caption {noteIsInfo ? 'text-muted-foreground' : 'text-destructive'}" data-testid="approve-card-note">{note}</p>{/if}
	</div>
{/if}

<AlertDialog.Root onOpenChange={(value) => (confirming = value)} open={confirming}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Deny "{job?.name}"?</AlertDialog.Title>

			<AlertDialog.Description>It has not run yet. The proposed task is discarded.</AlertDialog.Description>
		</AlertDialog.Header>

		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>

			<AlertDialog.Action onclick={deny}>Deny</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
