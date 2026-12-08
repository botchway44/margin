<script lang="ts">
	/** "For you": what needs the person, at most three cards, the rest behind "Show N more" (more cards, never an expander). */
	import ForYouCard from './ForYouCard.svelte';
	import HomeSection from './HomeSection.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import type { ForYouItem } from '#lib/utils/home-brief.ts';
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';

	interface Props {
		items: ForYouItem[];
		loaded: boolean;
		onopen: (item: ForYouItem) => void;
		ondone: (item: ForYouItem) => void;
	}

	const FIRST = 3;
	let { items, loaded, ondone, onopen }: Props = $props();
	let all = $state(false);

	const shown = $derived(all ? items : items.slice(0, FIRST));
</script>

<HomeSection testid="home-foryou" title="For you">
	{#if !loaded}
		<div class="flex flex-col gap-4" data-testid="foryou-loading">
			{#each [0, 1] as n (n)}<SkeletonBlock class="h-24 w-full rounded-2xl" />{/each}
		</div>
	{:else if items.length === 0}
		<p class="rounded-2xl bg-background p-6 text-body-sm text-muted-foreground" data-testid="foryou-empty">Nothing needs you right now. When a chat or a scheduled task needs an answer or an approval, it shows up here.</p>
	{:else}
		<div class="flex flex-col divide-y divide-border/60 overflow-hidden rounded-2xl bg-background" data-testid="foryou-list">
			{#each shown as item (item.id)}
				<ForYouCard {item} ondone={item.target.kind === 'task' ? () => ondone(item) : undefined} onopen={() => onopen(item)} />
			{/each}
		</div>

		{#if !all && items.length > FIRST}
			<Button class="mt-2 min-h-11 gap-1.5 text-muted-foreground lg:min-h-9" data-testid="foryou-more" onclick={() => (all = true)} variant="ghost">Show {items.length - FIRST} more <CaretDownIcon size={14} /></Button>
		{/if}
	{/if}
</HomeSection>
