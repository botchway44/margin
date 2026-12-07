<script lang="ts">
	/**
	 * Under a schedule_create call: the job as the chat store holds it (fetched by the id the store made, never taken
	 * from the model's text), with Approve and Not now. Approve is the same native confirmation and signature as in
	 * Settings (window.desktop.schedule); the model has no way to press it. Outside the desktop app it only says so.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ROUTES } from '#lib/constants/index.ts';
	import { approveJob, getJob } from '#lib/services/schedule.service.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { approveCardState, jobIdFromResult } from '#lib/utils/schedule-approve.ts';
	import { scheduleText } from '#lib/utils/schedule-label.ts';
	import { type JobRow, when } from '#lib/utils/schedule-tool.ts';
	import ClockIcon from 'phosphor-svelte/lib/ClockIcon';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	let { result }: { result: string | undefined } = $props();

	const id = $derived(jobIdFromResult(result));
	const hasBridge = typeof window !== 'undefined' && Boolean(window.desktop?.schedule);

	let job = $state<JobRow | null>(null);
	let dismissed = $state(false);
	let busy = $state(false);
	let note = $state('');

	async function load() {
		if (!id) return;

		try {
			job = await getJob(id);
		} catch {
			job = null;
		}
	}

	onMount(() => void load());

	const cardState = $derived(approveCardState(job, hasBridge));

	async function approve() {
		if (!job) return;

		busy = true;

		const outcome = await approveJob(job.id).catch((error: unknown) => ({ cancelled: false, error: error instanceof Error ? error.message : String(error), ok: false }));

		note = outcome.ok ? '' : outcome.cancelled ? 'Not approved.' : (outcome.error ?? 'Not approved.');
		busy = false;
		await load();
	}
</script>

{#if id && job && cardState !== 'gone' && !(dismissed && cardState !== 'approved')}
	<div class="my-2 flex flex-col gap-2 rounded-2xl border bg-card p-4 {cardState === 'approved' ? 'border-border' : 'border-amber-500'}" data-testid="approve-card" data-state={cardState}>
		<div class="flex items-center gap-2 text-body font-medium">
			<ClockIcon size={16} />

			<span class="min-w-0 truncate">{job.name}</span>
		</div>

		<p class="text-body-sm text-muted-foreground" data-testid="approve-card-schedule">{scheduleText(job.schedule)}</p>

		{#if job.googleAccounts?.length}
			<p class="text-caption text-muted-foreground" data-testid="approve-card-accounts">Reads: {job.googleAccounts.join(', ')}</p>
		{/if}

		{#if cardState === 'approved'}
			<p class="text-body-sm" data-testid="approve-card-approved">
				Approved.{job.nextRun ? ` First run at ${when(job.nextRun)}.` : ''}

				<a class="underline underline-offset-2" href="{resolve(ROUTES.SCHEDULED)}/{job.id}" onclick={(event) => { event.preventDefault(); goto(`${resolve(ROUTES.SCHEDULED)}/${job!.id}`); }}>Open its page</a>
			</p>
		{:else if cardState === 'approve'}
			<div class="flex gap-2">
				<Button disabled={busy} onclick={approve} size="sm">Approve</Button>

				<Button disabled={busy} onclick={() => (dismissed = true)} size="sm" variant="ghost">Not now</Button>
			</div>
		{:else}
			<p class="text-body-sm text-muted-foreground" data-testid="approve-card-desktop-only">Approve it in Margin's desktop app.</p>
		{/if}

		{#if note}<p class="text-caption text-destructive">{note}</p>{/if}
	</div>
{/if}
