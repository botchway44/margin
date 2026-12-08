<script lang="ts">
	/** "Catch up": one card for each topic Catch me up wrote (before its first run: the updates, grouped). Equal-height cards in a calm grid. */
	import HomeSection from './HomeSection.svelte';
	import TopicCard from './TopicCard.svelte';
	import SkeletonCard from '#lib/components/app/misc/SkeletonCard.svelte';
	import type { TopicView } from '#lib/utils/home-brief.ts';

	interface Props {
		topics: TopicView[];
		loaded: boolean;
		onopen: (topic: TopicView) => void;
		onall: () => void;
	}

	let { loaded, onall, onopen, topics }: Props = $props();
</script>

<HomeSection link={{ label: 'All updates', onclick: onall }} testid="home-topics" title="Catch up">
	{#if !loaded}
		<div aria-busy="true" class="grid auto-rows-fr grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="topics-loading">
			{#each [0, 1, 2] as n (n)}<SkeletonCard class="h-[11.25rem] rounded-2xl" />{/each}
		</div>
	{:else if topics.length === 0}
		<p class="rounded-2xl bg-muted/40 p-6 text-body-sm text-muted-foreground" data-testid="topics-empty">You are up to date. What your scheduled tasks find shows up here.</p>
	{:else}
		<div class="grid auto-rows-fr grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
			{#each topics.slice(0, 6) as topic (topic.key)}
				<TopicCard onopen={() => onopen(topic)} {topic} />
			{/each}
		</div>
	{/if}
</HomeSection>
