<script lang="ts">
	/** The frame of a screen one tap away in the Context tab: a back arrow at the top, a title, one short line, then the screen's rows. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import type { Snippet } from 'svelte';

	interface Props {
		children: Snippet;
		onback: () => void;
		subtitle?: string;
		testid: string;
		title: string;
	}

	let { children, onback, subtitle = '', testid, title }: Props = $props();
</script>

<div class="flex flex-col gap-3" data-testid={testid}>
	<div class="flex items-center gap-2">
		<Button aria-label="Back to the context" class="size-11" data-testid="context-back" onclick={onback} size="sm" variant="ghost"><ArrowLeftIcon size={16} /></Button>

		<div class="min-w-0 flex-1">
			<h2 class="truncate text-body font-medium">{title}</h2>

			{#if subtitle}<p class="text-caption text-muted-foreground">{subtitle}</p>{/if}
		</div>
	</div>

	{@render children()}
</div>
