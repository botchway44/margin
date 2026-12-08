<script lang="ts">
	/**
	 * What a page shows when the chat store did not answer (or not within 15 s): plain words, a Retry and a way back. The one error
	 * for every loading screen, so a stalled page is never a skeleton for ever and never a dead end.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';

	interface Props {
		/** what could not be read, in plain words: "the updates" */
		what?: string;
		onretry: () => void;
		testid?: string;
		/** hide the way back where the page already is Home or has its own */
		back?: boolean;
	}

	let { back = true, onretry, testid = 'load', what = 'this' }: Props = $props();
</script>

<div class="flex flex-col items-start gap-3 rounded-2xl bg-muted/40 p-4 text-body-sm text-muted-foreground" data-testid="{testid}-error" role="alert">
	<p>Could not load {what}. The chat store did not answer.</p>

	<div class="flex flex-wrap gap-2">
		<ActionButton class="min-h-11 lg:min-h-9" data-testid="{testid}-retry" onclick={onretry} variant="secondary" verb="Retry" />

		{#if back}
			<Button class="min-h-11 lg:min-h-9" data-testid="{testid}-back" onclick={() => goto(resolve(ROUTES.HOME))} size="sm" variant="ghost">Go to Home</Button>
		{/if}
	</div>
</div>
