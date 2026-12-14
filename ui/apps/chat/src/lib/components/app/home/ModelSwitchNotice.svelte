<script lang="ts">
	/**
	 * Home's one line about the last change of the chat model (docs/plans/change-model.md 3.6.8): "Gemma 4 12B did not start, so Margin went back to Qwen4 35B A3B. <why>"
	 * or "Margin is now using Gemma 4 12B." The window reloads while a model is switched, so this is where the person learns how it ended. The store wrote the sentence;
	 * Close tells the store it was seen, and it does not come back. Never shown while a change is still being made.
	 */
	import { modelSwitch } from '#lib/stores/model-switch.svelte.ts';
	import { switchNotice } from '#lib/utils/model-switch.ts';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { onMount } from 'svelte';

	onMount(() => {
		void modelSwitch.refresh();
	});

	const notice = $derived(switchNotice(modelSwitch.data));
</script>

{#if notice}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-muted px-4 py-2 text-body-sm" data-state={notice.state} data-testid="model-switch-notice" role="status">
		<span class="min-w-0 flex-1 basis-60" data-testid="model-switch-sentence">{notice.sentence}</span>

		<button aria-label="Close this notice" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground lg:size-9" data-testid="model-switch-close" onclick={() => void modelSwitch.acknowledge()} type="button"><XIcon size={16} /></button>
	</div>
{/if}
