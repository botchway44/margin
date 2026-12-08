<script lang="ts">
	/** "Catch up": the updates that came in, grouped into one card for each topic (a scheduled task). Equal-height cards in a calm grid. */
	import HomeSection from './HomeSection.svelte';
	import TopicCard from './TopicCard.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import type { Topic } from '#lib/utils/home-brief.ts';

	interface Props {
		topics: Topic[];
		loaded: boolean;
		onopen: (topic: Topic) => void;
		onall: () => void;
	}

	let { loaded, onall, onopen, topics }: Props = $props();
</script>

<HomeSection link={{ label: 'All updates', onclick: onall }} testid="home-topics" title="Catch up">
	{#if !loaded}
		<div class="grid auto-rows-fr grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
			{#each [0, 1, 2] as n (n)}<SkeletonBlock class="h-40 rounded-2xl" />{/each}
		</div>
	{:else if topics.length === 0}
		<p class="rounded-2xl bg-muted/40 p-6 text-body-sm text-muted-foreground" data-testid="topics-empty">You are up to date. What your scheduled tasks find shows up here.</p>
	{:else}
		<div class="grid auto-rows-fr grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
			{#each topics.slice(0, 6) as topic (topic.job)}
				<TopicCard onopen={() => onopen(topic)} {topic} />
			{/each}
		</div>
	{/if}
</HomeSection>
