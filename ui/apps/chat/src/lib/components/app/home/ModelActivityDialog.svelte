<script lang="ts">
	/** The model activity chart, big: pick a time range up to the last 24 hours, or a day of the last 30. */
	import ModelActivityChart from './ModelActivityChart.svelte';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { untrack } from 'svelte';

	let { open = $bindable(false) }: { open: boolean } = $props();

	// the live browser page sits over the window: it steps aside while this is open (untracked: changed, not read)
	$effect(() => {
		if (!open) return;

		untrack(() => sidePanel.cover());

		return () => untrack(() => sidePanel.uncover());
	});
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="gap-0 p-0 md:w-[calc(100vw-4rem)]! md:max-w-5xl!" data-testid="model-activity-dialog">
		<Dialog.Header class="border-b border-border/40 p-5">
			<Dialog.Title class="text-title">Model activity</Dialog.Title>

			<Dialog.Description class="text-body-sm text-muted-foreground">Writing and reading speed, and the wait before an answer starts, recorded for the last 30 days.</Dialog.Description>
		</Dialog.Header>

		<div class="p-6">
			{#if open}<ModelActivityChart big onasked={() => (open = false)} />{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
