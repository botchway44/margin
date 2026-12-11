<script lang="ts">
	/**
	 * The end of a paged list. Scrolling near it loads the next page on its own; the "Load more" button is always
	 * there as well, for the keyboard and for people who ask their system to reduce motion (nothing then moves by itself).
	 * While a page is on its way the button gives way to skeleton rows of the same height, so nothing below jumps.
	 */
	import SkeletonBlock from './SkeletonBlock.svelte';

	interface PagedList {
		hasMore: boolean;
		loadingMore: boolean;
		error: string | null;
		items: unknown[];
		loadMore: () => Promise<void>;
	}

	interface Props {
		list: PagedList;
		/** skeleton rows shown while the next page loads */
		rows?: number;
		/** classes of one skeleton row (its height) and of the button, so both match the rows above */
		rowClass?: string;
		class?: string;
		testid?: string;
	}

	let { class: className = '', list, rowClass = 'h-9', rows = 3, testid = 'list' }: Props = $props();

	let end = $state<HTMLElement | null>(null);

	/** New rows slide or fade in; watching starts after them, or the end still looks close and the next page loads at once. */
	const SETTLE_MS = 400;

	// a new observer after every page: an element still in view fires again, so a short page chains into the next
	$effect(() => {
		void list.items.length;

		if (!end || typeof IntersectionObserver === 'undefined') return;

		const observer = new IntersectionObserver(
			(entries) => {
				// asked for at the moment it matters: someone who reduces motion gets a page only from the button
				if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

				if (entries.some((entry) => entry.isIntersecting)) void list.loadMore();
			},
			{ rootMargin: '240px' }
		);
		const target = end;
		const timer = setTimeout(() => observer.observe(target), SETTLE_MS);

		return () => {
			clearTimeout(timer);
			observer.disconnect();
		};
	});
</script>

{#if list.hasMore || list.loadingMore || list.error}
	<div bind:this={end} class="flex flex-col gap-1 {className}" data-testid="{testid}-end">
		{#if list.loadingMore}
			<div class="flex flex-col gap-1" data-testid="{testid}-more-loading">
				{#each Array.from({ length: rows }, (_, n) => n) as n (n)}
					<SkeletonBlock class="w-full rounded-lg {rowClass}" />
				{/each}
			</div>
		{:else}
			{#if list.error}
				<p class="px-2 text-caption text-muted-foreground" data-testid="{testid}-more-error">Could not load more: {list.error}</p>
			{/if}

			<button
				class="flex min-h-9 w-full cursor-pointer items-center justify-center rounded-lg px-2 py-1.5 text-body-sm text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground max-md:min-h-12"
				data-testid="{testid}-load-more"
				onclick={() => list.loadMore()}
				type="button"
			>
				{list.error ? 'Try again' : 'Load more'}
			</button>
		{/if}
	</div>
{/if}
