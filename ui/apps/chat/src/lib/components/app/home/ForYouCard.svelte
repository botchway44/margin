<script lang="ts">
	/**
	 * One thing that waits for the person: a bold title, two lines of plain summary, and at the right the shared status-and-actions column (status
	 * pill on top, ONE primary button below it, the same layout as every other card). The button that navigates to the chat or page where it is dealt with. Nothing opens or expands here. The quiet
	 * icon (mark done) only appears for a task, where it works. The WHOLE card opens it (a stretched, mouse-only layer
	 * behind the buttons); the Answer button stays the keyboard and screen-reader target.
	 */
	import StatusActions from '#lib/components/app/misc/StatusActions.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import type { ForYouItem } from '#lib/utils/home-brief.ts';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';

	interface Props {
		item: ForYouItem;
		onopen: () => void;
		ondone?: () => void;
	}

	let { item, ondone, onopen }: Props = $props();
</script>

{#snippet buttons()}
	<Button class="min-h-11 rounded-full px-5 lg:min-h-9" data-testid="foryou-action" onclick={onopen}>{item.action}</Button>

	{#if ondone}
		<button aria-label="Mark done" class="flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:size-9" data-testid="foryou-done" onclick={ondone} title="Mark done" type="button"><CheckIcon size={18} /></button>
	{/if}
{/snippet}

<article class="group relative flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 transition-colors hover:bg-muted/40" data-testid="foryou-card" id={item.id}>
	<button aria-hidden="true" class="absolute inset-0 cursor-pointer focus:outline-none" data-testid="foryou-card-open" onclick={onopen} tabindex="-1" type="button"></button>

	<div class="pointer-events-none relative min-w-0 basis-full md:flex-1 md:basis-0">
		<h3 class="text-body font-semibold">{item.title}</h3>

		<p class="mt-0.5 line-clamp-2 text-body-sm text-muted-foreground">{item.summary}</p>

		{#if item.meta}<span class="mt-1.5 inline-block max-w-full truncate rounded-full bg-muted px-2.5 py-0.5 align-middle text-caption text-muted-foreground" data-testid="foryou-meta">{item.meta}</span>{/if}
	</div>

	<StatusActions actions={buttons} status={{ text: item.chip, tone: item.tone === 'bad' ? 'bad' : 'attention' }} />
</article>
