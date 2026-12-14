<script lang="ts">
	/**
	 * ONE sentence and ONE button when Margin has no chat model that works (docs/plans/change-model.md 3.7). It stands where a dead chat would be:
	 * Home, New chat and the chat box. The store decides when (modelsStateStore, from GET /api/models/state); the button opens the same chooser as first run.
	 * Nothing here guesses: with no reason from the store it renders nothing, and a model that is only loading or being retried keeps Home's own line.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { chooserOpener } from '#lib/services/models-state.service.ts';
	import { modelsStateStore } from '#lib/stores/models-state.svelte.ts';
	import { onMount } from 'svelte';

	let { class: className = '' }: { class?: string } = $props();

	const reason = $derived(modelsStateStore.reason);
	const words = $derived(modelsStateStore.current?.words ?? '');
	const opener = chooserOpener();
	let opening = $state(false);
	let failed = $state(false);

	onMount(() => {
		modelsStateStore.start();

		return () => modelsStateStore.stop();
	});

	async function setUp() {
		if (!opener || !reason || opening) return;

		opening = true;
		failed = false;

		try {
			const answer = await opener({ reason });

			failed = answer.ok === false;
		} catch {
			failed = true;
		}

		opening = false;
	}
</script>

{#if reason}
	<div class="pointer-events-auto flex w-full max-w-xl flex-col items-start gap-3 rounded-xl border border-border bg-background p-4 {className}" data-reason={reason} data-testid="model-setup-notice">
		<p class="text-body-sm" data-testid="model-setup-words">{words}</p>

		{#if opener}
			<Button class="min-h-11 lg:min-h-9" data-testid="model-setup-button" disabled={opening} onclick={setUp}>Set up a model</Button>

			{#if failed}<p class="text-caption text-destructive" data-testid="model-setup-failed" role="alert">Margin could not open the model setup. Please try again.</p>{/if}
		{:else}
			<p class="text-caption text-muted-foreground" data-testid="model-setup-browser">Open the Margin app to set up a model.</p>
		{/if}
	</div>
{/if}
