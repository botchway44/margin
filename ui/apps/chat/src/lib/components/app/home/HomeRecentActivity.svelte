<script lang="ts">
	/** Under the new-chat form: the three newest things (what waits for you first), and a way to all of them on Home. */
	import ActivityCard from './ActivityCard.svelte';
	import { activity, type ActivityItem, loadHome } from '#lib/services/home.service.ts';
	import { openTask } from '#lib/services/task-nav.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onMount } from 'svelte';

	let items = $state<ActivityItem[] | null>(null);

	onMount(async () => {
		items = activity(await loadHome());
	});
</script>

{#if items?.length}
	<section class="mx-auto mt-10 w-full max-w-3xl px-1" data-testid="glance-artifacts">
		<div class="mb-3 flex items-baseline justify-between px-1">
			<h2 class="text-body-sm text-muted-foreground">Recent activity</h2>

			<button class="text-body-sm text-muted-foreground hover:text-foreground" onclick={() => goto('#/home')} type="button">View all</button>
		</div>

		<div class="grid grid-cols-3 gap-3">
			{#each items.slice(0, 3) as item (item.id)}
				<ActivityCard {item} onclick={() => (item.artifact ? sidePanel.show('files', item.artifact.path) : item.task ? openTask(item.task) : goto(item.href))} />
			{/each}
		</div>
	</section>
{/if}
