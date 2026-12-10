<script lang="ts">
	/**
	 * "Catch up": above it the "Needs you" row (urgent updates that stay until handled), then one card for each topic Catch me up wrote (before its first
	 * run: the updates, grouped). Equal-height cards in a calm grid. With urgent items and no other cards, the empty line says "Nothing else new."
	 */
	import HomeNeedsYou from './HomeNeedsYou.svelte';
	import HomeSection from './HomeSection.svelte';
	import TopicCard from './TopicCard.svelte';
	import SkeletonCard from '#lib/components/app/misc/SkeletonCard.svelte';
	import type { NeedsListing, UpdateItem } from '#lib/services/updates.service.ts';
	import type { TopicView } from '#lib/utils/home-brief.ts';

	interface Props {
		topics: TopicView[];
		loaded: boolean;
		/** the urgent updates still waiting; null on an older store (no row) */
		needs: NeedsListing | null;
		onchanged: () => void;
		onfail: (text: string) => void;
		onmore: () => void;
		onopenneed: (item: UpdateItem) => void;
		onopen: (topic: TopicView) => void;
		onall: () => void;
	}

	let { loaded, needs, onall, onchanged, onfail, onmore, onopen, onopenneed, topics }: Props = $props();
</script>

<HomeSection link={{ label: 'All updates', onclick: onall }} testid="home-topics" title="Catch up">
	{#if loaded}<HomeNeedsYou {needs} {onchanged} {onfail} {onmore} onopen={onopenneed} />{/if}

	{#if !loaded}
		<div aria-busy="true" class="grid auto-rows-fr grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="topics-loading">
			{#each [0, 1, 2] as n (n)}<SkeletonCard class="h-[11.25rem] rounded-2xl" />{/each}
		</div>
	{:else if topics.length === 0}
		<p class="rounded-2xl bg-muted/40 p-6 text-body-sm text-muted-foreground" data-testid="topics-empty">{needs?.items.length ? 'Nothing else new.' : 'You are up to date. What your scheduled tasks find shows up here.'}</p>
	{:else}
		<div class="grid auto-rows-fr grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
			{#each topics.slice(0, 6) as topic (topic.key)}
				<TopicCard onopen={() => onopen(topic)} {topic} />
			{/each}
		</div>
	{/if}
</HomeSection>
