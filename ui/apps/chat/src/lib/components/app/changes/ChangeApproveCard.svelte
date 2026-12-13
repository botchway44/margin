<script lang="ts">
	/**
	 * Under a tool call that only PREPARED a change (a Google Sheets write): the change as the chat store holds it (fetched by the id the store made,
	 * never from the model's words), the spreadsheet, the tab and each cell with what it holds now and what it will hold, and Approve or Deny.
	 * The card can NEVER approve by itself: Approve asks the desktop app, which fetches the record itself, shows its own native dialog and signs
	 * only if the person presses Approve there. The model has no way to press anything. After a write the card offers Undo, which prepares a
	 * second change that goes through the same native dialog. Names no connector: it is found by the first line the store writes.
	 */
	import ChangeCells from './ChangeCells.svelte';
	import ChangeReviewDialog from './ChangeReviewDialog.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { approveChange, canApproveChanges, denyChange, getChange, undoChange } from '#lib/services/changes.service.ts';
	import { describeError, StoreError } from '#lib/services/store-error.ts';
	import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
	import { changeIdFromResult, type ChangeRecord, GONE_LINE, headline, oneLine, outcomeNote, phaseLine, previewRows, shownValue } from '#lib/utils/change-approve.ts';
	import InfoIcon from 'phosphor-svelte/lib/InfoIcon';
	import TableIcon from 'phosphor-svelte/lib/TableIcon';
	import { onMount } from 'svelte';

	let { result, toolName }: { result: string | undefined; toolName?: string } = $props();

	const id = $derived(changeIdFromResult(result, false, toolName));
	const canApprove = canApproveChanges();

	let change = $state<ChangeRecord | null>(null);
	let undoing = $state<ChangeRecord | null>(null); // the undo that waits for a yes: shown in the same layout
	let loaded = $state(false);
	let gone = $state(false);
	let failure = $state('');
	let busy = $state(false);
	let note = $state('');
	let review = $state(false);

	// what the card shows: the undo while it waits, else the change itself
	const shown = $derived(undoing ?? change);
	const phase = $derived(gone ? 'gone' : failure && !shown ? 'error' : (shown?.state ?? 'loading'));
	const preview = $derived(shown ? previewRows(shown.cells) : { more: 0, rows: [] });
	const conversationId = $derived(conversationsStore.activeConversation?.id ?? '');

	async function load(): Promise<void> {
		if (!id) return;

		try {
			change = await getChange(id, conversationId);
			failure = '';
			gone = false;
			undoing = null;

			if (change.undoId) {
				const later = await getChange(change.undoId, conversationId).catch(() => null);

				undoing = later?.state === 'waiting' ? later : null;
			}
		} catch (error) {
			if (error instanceof StoreError && error.status === 404) gone = true;
			else failure = describeError(error);
		} finally {
			loaded = true;
		}
	}

	onMount(() => void load());

	/** Asks the desktop app; it shows its own dialog. Whatever it answers, the card then reads the record again from the store: the state comes from there. */
	async function approve(): Promise<void> {
		const target = shown;

		if (!target || busy) return;

		busy = true;
		note = '';

		try {
			const outcome = await approveChange(target.id, conversationId);

			note = outcomeNote(outcome);
			await load();
		} catch (error) {
			note = describeError(error);
		} finally {
			busy = false;
		}
	}

	async function deny(): Promise<void> {
		const target = shown;

		if (!target || busy) return;

		busy = true;
		note = '';

		try {
			await denyChange(target.id, conversationId);
			await load();
			note = target.kind === 'undo' ? 'Undo cancelled. The new values stay.' : '';
		} catch (error) {
			note = describeError(error);
		} finally {
			busy = false;
		}
	}

	async function undo(): Promise<void> {
		if (!change || busy) return;

		busy = true;
		note = '';

		try {
			undoing = await undoChange(change.id, conversationId);
		} catch (error) {
			note = describeError(error);
		} finally {
			busy = false;
		}
	}
</script>

{#if id}
	<Loadable back={false} onretry={load} state={{ count: 1, failed: failure !== '' && !shown && !gone, loaded }} testid="change-card" what="the change">
		{#snippet skeleton()}
			<SkeletonBlock class="my-2 h-40 rounded-2xl" />
		{/snippet}

		<div class="my-2 flex flex-col gap-3 rounded-2xl border border-border bg-card p-4" data-state={phase} data-testid="change-card">
			{#if gone}
				<p class="text-body-sm text-muted-foreground" data-testid="change-gone">{GONE_LINE}</p>
			{:else if shown}
				<div class="flex items-start gap-2 text-body font-medium">
					<TableIcon class="mt-0.5 shrink-0" size={16} />

					<span class="min-w-0 break-words" data-testid="change-headline">{headline(shown)}</span>
				</div>

				<p class="text-body-sm break-words text-muted-foreground" data-testid="change-where">Tab: {oneLine(shown.tabTitle, 60)} &middot; {oneLine(shown.account, 100)}</p>

				{#if shown.ownerNote}
					<p class="flex items-start gap-2 text-body-sm break-words text-muted-foreground" data-testid="change-owner"><InfoIcon class="mt-0.5 shrink-0" size={16} />{oneLine(shown.ownerNote, 160)}</p>
				{/if}

				<div class="flex flex-col">
					<ChangeCells cells={preview.rows} limit={120} onshowall={() => (review = true)} />

					{#if preview.more > 0}
						<p class="border-t border-border pt-2 text-body-sm text-muted-foreground" data-testid="change-more">and {preview.more} more</p>
					{/if}
				</div>

				{#if shown.state === 'waiting'}
					<div class="flex flex-wrap gap-2">
						{#if canApprove}
							{#if preview.more > 0}
								<ActionButton data-testid="change-review" disabled={busy} label="Review all {shown.cells.length}" onclick={() => (review = true)} verb="Review" />
							{:else}
								<ActionButton busy={busy} busyLabel="Waiting for the dialog..." data-testid="change-approve" disabled={busy} onclick={approve} verb="Approve" />
							{/if}
						{:else}
							<p class="self-center text-body-sm text-muted-foreground" data-testid="change-desktop-only">Approve it in Margin's desktop app.</p>
						{/if}

						<ActionButton data-testid="change-deny" disabled={busy} onclick={deny} variant="outline" verb="Deny" />
					</div>
				{:else}
					<p class="text-body-sm" data-testid="change-phase">{phaseLine(shown)}</p>

					{#if shown.state === 'stale'}
						<ul class="flex flex-col gap-0.5 text-body-sm text-muted-foreground" data-testid="change-now">
							{#each Object.entries(shown.nowShown) as [a1, now] (a1)}
								<li data-cell={a1}>{a1} is now {shownValue(now, '', 120).text}</li>
							{/each}
						</ul>
					{/if}

					{#if shown.state === 'written' && shown.kind === 'write' && shown.canUndo && !undoing}
						<div class="flex gap-2">
							<ActionButton data-testid="change-undo" disabled={busy} onclick={undo} variant="outline" verb="Undo" />
						</div>
					{/if}
				{/if}
			{/if}

			{#if note}<p class="text-caption {note.startsWith('Cancelled') || note.startsWith('Undo cancelled') ? 'text-muted-foreground' : 'text-destructive'}" data-testid="change-note">{note}</p>{/if}
		</div>

		{#if shown}
			<ChangeReviewDialog bind:open={review} {busy} {canApprove} change={shown} onapprove={approve} ondeny={deny} />
		{/if}
	</Loadable>
{/if}
