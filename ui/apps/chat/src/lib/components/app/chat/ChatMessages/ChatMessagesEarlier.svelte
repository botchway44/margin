<script lang="ts">
	/**
	 * The top of a long chat that is read a page at a time (C-106): while older messages exist, a "Load earlier messages" button, and
	 * skeleton rows of the same column while a page comes. Scrolling near the top loads the next page by itself (not under reduced
	 * motion: the button is then the only way, like every other paged list). The scroll place is kept: the height the new rows add is
	 * added to the scroll position, so what the person was reading does not move.
	 */
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
	import { deviceStore } from '#lib/stores/index.ts';
	import { keepPlaceWhile } from '#lib/utils/keep-place.ts';
	import { tick } from 'svelte';

	interface Pager {
		hasOlder: boolean;
		loadingOlder: boolean;
		error: string | null;
		loadOlder: () => Promise<void>;
	}

	interface Props {
		paging: Pager;
		/** how many messages are held: a new page re-arms the watcher */
		held: number;
	}

	let { held, paging }: Props = $props();

	let top = $state<HTMLElement | null>(null);

	/** The new rows lay out (and any fade ends) before watching starts, or the top still looks close and the next page loads at once. */
	const SETTLE_MS = 400;

	async function loadEarlier() {
		if (!top) return;

		await keepPlaceWhile(top, deviceStore.isMobile, async () => {
			await paging.loadOlder();
			await tick();
		});
	}

	$effect(() => {
		void held;

		if (!top || typeof IntersectionObserver === 'undefined') return;

		const observer = new IntersectionObserver(
			(entries) => {
				if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

				if (entries.some((entry) => entry.isIntersecting)) void loadEarlier();
			},
			{ rootMargin: '240px' }
		);
		const target = top;
		const timer = setTimeout(() => observer.observe(target), SETTLE_MS);

		return () => {
			clearTimeout(timer);
			observer.disconnect();
		};
	});
</script>

{#if paging.hasOlder || paging.loadingOlder || paging.error}
	<!-- one fixed height whether it holds the button or the skeleton, so the messages under it never move when a page starts to come -->
	<div
		bind:this={top}
		class="mx-auto mt-4 flex h-20 w-full max-w-3xl flex-col justify-center gap-1"
		data-testid="chat-earlier"
	>
		{#if paging.loadingOlder}
			<div aria-busy="true" data-testid="chat-earlier-loading">
				<SkeletonText lineClass="h-4" lines={3} />
			</div>
		{:else}
			{#if paging.error}
				<p
					class="px-2 text-center text-caption text-muted-foreground"
					data-testid="chat-earlier-error"
				>
					Could not load earlier messages: {paging.error}
				</p>
			{/if}

			<button
				class="flex min-h-9 w-full cursor-pointer items-center justify-center rounded-lg px-2 py-1.5 text-body-sm text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground max-md:min-h-12"
				data-testid="chat-earlier-load"
				onclick={() => void loadEarlier()}
				type="button"
			>
				{paging.error ? 'Try again' : 'Load earlier messages'}
			</button>
		{/if}
	</div>
{/if}
