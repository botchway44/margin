<script lang="ts">
	/** The new-chat greeting: a time-of-day line, then one quiet line saying what waits for you (only when something does). */
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { type HomeSnapshot } from '#lib/services/home.service.ts';
	import { lastHome, loadHomeCached } from '#lib/services/home-cache.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onDestroy, onMount } from 'svelte';

	/** what was read last (kept across pages), so the line shows at once; null only before the first answer of this window */
	let snap = $state<HomeSnapshot | null>(lastHome());
	let timer: ReturnType<typeof setInterval> | undefined;

	onMount(() => {
		const refresh = async () => {
			const next = await loadHomeCached();

			// a failed look keeps the line that is there; with nothing held it is just no line (this greeting is not a place for an error)
			if (next.store || !snap) snap = next;
		};

		void refresh();
		timer = setInterval(refresh, 30_000);
	});
	onDestroy(() => clearInterval(timer));

	const hour = new Date().getHours();
	const greeting = hour < 5 ? 'Late night thoughts' : hour < 12 ? 'Morning thoughts' : hour < 18 ? 'Afternoon thoughts' : 'Evening thoughts';

	const review = $derived(
		(snap?.tasks?.filter((t) => t.status === 'review').length ?? 0) +
			(snap?.jobs?.filter((j) => !j.approved).length ?? 0) +
			(snap?.updates?.unread ?? 0)
	);
	const doing = $derived(snap?.tasks?.filter((t) => t.status === 'todo' || t.status === 'doing').length ?? 0);
	const parts = $derived(
		[review ? `${review} to review` : '', doing ? `${doing} on my list` : ''].filter(Boolean)
	);
</script>

<div class="text-center" data-testid="home-glance">
	<h1 class="font-serif text-display font-normal tracking-tight">{greeting}</h1>

	<!-- the line has a slot of its own (one body-sm line), so the greeting does not move when the counts arrive or when there are none -->
	<div class="mt-2 flex h-6 items-center justify-center" data-testid="glance-slot">
		{#if !snap}
			<SkeletonBlock class="h-4 w-44" />
		{:else if parts.length}
			<button class="text-body-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" data-testid="glance-status" onclick={() => goto('#/home')} type="button">
				{parts.join(' · ')}
			</button>
		{/if}
	</div>
</div>
