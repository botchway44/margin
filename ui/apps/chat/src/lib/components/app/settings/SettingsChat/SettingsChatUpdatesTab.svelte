<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { clearUpdates, markUpdatesRead, type UpdateItem } from '#lib/services/updates.service.ts';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import { when } from '#lib/utils/schedule-tool.ts';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';

	interface Props {
		/** Drawn inside the phone's settings sheet. */
		inset?: boolean;
	}

	let { inset = false }: Props = $props();
	let busy = $state(false);

	const LABEL: Record<UpdateItem['kind'], string> = {
		alert: 'It saw something',
		missed: 'Missed',
		problem: 'Problem',
		report: 'Report',
		skipped: 'Not run'
	};

	onMount(() => updatesStore.refresh());

	async function act(work: () => Promise<unknown>) {
		busy = true;
		try {
			await work();
			await updatesStore.refresh();
			updatesStore.refreshDock();
		} finally {
			busy = false;
		}
	}
</script>

<div in:fade={{ duration: 150 }} class={inset ? 'space-y-4 px-4 py-3' : 'space-y-4'}>
	<div>
		<h3 class="text-heading">Updates</h3>

		<p class="text-body-sm text-muted-foreground">
			What your scheduled jobs found or finished.
		</p>
	</div>

	{#if updatesStore.items.length === 0}
		<p class="text-body-sm text-muted-foreground">
			Nothing yet.
		</p>
	{:else}
		<div class="flex gap-2">
			<Button variant="outline" disabled={busy || updatesStore.unread === 0} onclick={() => act(() => markUpdatesRead('all'))}>
				Mark all read
			</Button>

			<Button variant="outline" disabled={busy} onclick={() => act(() => clearUpdates('all'))}>Clear all</Button>
		</div>
	{/if}

	{#each updatesStore.items as item (item.id)}
		<div class="space-y-1 rounded-lg border p-3 {item.read ? 'border-border' : 'border-primary'}">
			<div class="flex flex-wrap items-baseline justify-between gap-2">
				<span class="text-body-sm font-medium">{item.title}</span>

				<span class="text-caption {item.kind === 'alert' || item.kind === 'problem' ? 'text-primary' : 'text-muted-foreground'}">
					{LABEL[item.kind]}{item.urgent ? ' · urgent' : ''}
				</span>
			</div>

			<p class="text-caption text-muted-foreground">{item.jobName} · {when(item.time)}</p>

			{#if item.body}
				<p class="whitespace-pre-wrap text-body-sm">{item.body}</p>
			{/if}

			<div class="flex gap-2 pt-1">
				{#if !item.read}
					<Button variant="outline" disabled={busy} onclick={() => act(() => markUpdatesRead([item.id]))}>Mark read</Button>
				{/if}

				<Button variant="outline" disabled={busy} onclick={() => act(() => clearUpdates([item.id]))}>Dismiss</Button>
			</div>
		</div>
	{/each}
</div>
