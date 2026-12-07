<script lang="ts">
	/** The new-chat greeting: a time-of-day line, then one quiet line saying what waits for you (only when something does). */
	import { type HomeSnapshot,loadHome } from '#lib/services/home.service.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onDestroy, onMount } from 'svelte';

	let snap = $state<HomeSnapshot | null>(null);
	let timer: ReturnType<typeof setInterval> | undefined;

	onMount(() => {
		const refresh = async () => (snap = await loadHome());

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

	{#if parts.length}
		<button class="mt-2 text-body-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" data-testid="glance-status" onclick={() => goto('#/home')} type="button">
			{parts.join(' · ')}
		</button>
	{/if}
</div>
