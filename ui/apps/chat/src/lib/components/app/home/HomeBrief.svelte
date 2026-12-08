<script lang="ts">
	/** The top of Home: a time-of-day greeting, one line with the live counts as emphasised words, and how old the data is, with a refresh. */
	import { briefLine, greetingFor, updatedLabel } from '#lib/utils/home-brief.ts';
	import ArrowsClockwiseIcon from 'phosphor-svelte/lib/ArrowsClockwiseIcon';
	import { onDestroy, onMount } from 'svelte';

	interface Props {
		todos: number;
		topics: number;
		/** false until the first answer from the store: the line is a skeleton, not a wrong zero */
		loaded: boolean;
		/** when the numbers were fetched (ms), or null */
		updatedAt: number | null;
		refreshing: boolean;
		onrefresh: () => void;
	}

	let { loaded, onrefresh, refreshing, todos, topics, updatedAt }: Props = $props();
	let now = $state(Date.now());
	let tick: ReturnType<typeof setInterval> | undefined;

	onMount(() => (tick = setInterval(() => (now = Date.now()), 20_000)));
	onDestroy(() => clearInterval(tick));

	const parts = $derived(briefLine(todos, topics));
</script>

<header class="flex flex-wrap items-end justify-between gap-x-6 gap-y-4" data-testid="home-header">
	<div class="min-w-0">
		<h1 class="font-serif text-display font-normal tracking-tight" data-testid="home-greeting">{greetingFor(new Date().getHours())}</h1>

		<p class="mt-2 text-title font-normal text-muted-foreground" data-testid="home-brief">
			{#if !loaded}
				<span aria-hidden="true" class="inline-block h-5 w-64 max-w-full animate-pulse rounded bg-muted align-middle motion-reduce:animate-none"></span>
			{:else}
				{#each parts as part, i (i)}{#if part.strong}<strong class="font-medium text-primary" data-testid={part.text.includes('topic') ? 'brief-topics' : 'brief-todos'}>{part.text}</strong>{:else}{part.text}{/if}{/each}
			{/if}
		</p>
	</div>

	<button class="flex min-h-11 min-w-11 items-center gap-1.5 rounded-full bg-muted/60 px-4 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none lg:min-h-9" data-testid="home-refresh" onclick={onrefresh} type="button">
		<span data-testid="home-updated">{updatedLabel(now, updatedAt)}</span>

		<ArrowsClockwiseIcon aria-label="Refresh" class={refreshing ? 'animate-spin motion-reduce:animate-none' : ''} size={14} />
	</button>
</header>
