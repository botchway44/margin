<script lang="ts">
	/**
	 * One thing that waits for the person: a bold title, two lines of plain summary, one status chip at the right, and ONE
	 * primary button that navigates to the chat or page where it is dealt with. Nothing opens or expands here. The quiet
	 * icon (mark done) only appears for a task, where it works.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import type { ForYouItem } from '#lib/utils/home-brief.ts';
	import CalendarDotsIcon from 'phosphor-svelte/lib/CalendarDotsIcon';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import CheckSquareOffsetIcon from 'phosphor-svelte/lib/CheckSquareOffsetIcon';
	import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';
	import WarningIcon from 'phosphor-svelte/lib/WarningIcon';

	interface Props {
		item: ForYouItem;
		onopen: () => void;
		ondone?: () => void;
	}

	let { item, ondone, onopen }: Props = $props();

	const Icon = $derived(item.target.kind === 'job' ? (item.tone === 'bad' ? WarningIcon : CalendarDotsIcon) : item.chip === 'Needs your input' ? QuestionIcon : CheckSquareOffsetIcon);
	const chipTone = $derived(item.tone === 'bad' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary');
</script>

<article class="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] gap-x-4 gap-y-2 rounded-2xl bg-muted/40 p-5 md:p-6" data-testid="foryou-card" id={item.id}>
	<span class="row-span-1 flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-foreground md:row-span-3"><Icon size={18} /></span>

	<h3 class="min-w-0 self-center text-body font-semibold">{item.title}</h3>

	<span class="shrink-0 self-center justify-self-end rounded-full px-2.5 py-0.5 text-caption {chipTone}" data-testid="foryou-chip">{item.chip}</span>

	<p class="col-span-2 col-start-2 row-start-2 line-clamp-2 text-body-sm text-muted-foreground md:col-span-1">{item.summary}</p>

	<span class="col-start-2 row-start-3 min-w-0 self-center truncate text-caption text-muted-foreground">{item.meta}</span>

	<div class="col-start-3 row-start-3 flex shrink-0 items-center gap-1.5 max-md:mt-2 md:row-span-2 md:row-start-2 md:self-end">
		{#if ondone}
			<button aria-label="Mark done" class="flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:size-9" data-testid="foryou-done" onclick={ondone} title="Mark done" type="button"><CheckIcon size={18} /></button>
		{/if}

		<Button class="min-h-11 px-5 lg:min-h-9" data-testid="foryou-action" onclick={onopen}>{item.action}</Button>
	</div>
</article>
