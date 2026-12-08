<script lang="ts">
	/**
	 * The Systems page: the full control panel for the parts of the app (the model's activity, the chat model, the chat store,
	 * the sandbox, traces, web search, approvals, logs). It is the whole panel Home used to carry, unchanged; Home keeps one
	 * compact row that links here.
	 */
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import SystemsPanel from './SystemsPanel.svelte';
	import { loadHome } from '#lib/services/home.service.ts';
	import { systemsStatus, type SystemsState } from '#lib/services/systems.service.ts';
	import { modelActivity } from '#lib/stores/model-activity.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { onDestroy, onMount } from 'svelte';

	let systems = $state<SystemsState | null>(null);
	let approvals = $state<Awaited<ReturnType<typeof loadHome>>['approvals'] | undefined>();
	let loaded = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;
	let stopWatching: (() => void) | undefined;

	async function refresh() {
		const [status, snap] = await Promise.all([systemsStatus().catch(() => null), loadHome()]);

		systems = status;
		approvals = snap.approvals;
		loaded = true;
	}

	onMount(() => {
		void refresh();
		timer = setInterval(refresh, 10_000);
		stopWatching = modelActivity.watch();
	});
	onDestroy(() => {
		clearInterval(timer);
		stopWatching?.();
	});
</script>

<div class="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 pb-16 pt-(--page-top) md:px-8 md:pt-8" data-testid="systems-page">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<h1 class="font-serif text-display font-normal tracking-tight">Systems</h1>

		<button class="min-h-11 rounded-md px-1 text-body-sm text-muted-foreground hover:text-foreground lg:min-h-9" onclick={() => sidePanel.show('logs')} type="button">Logs</button>
	</div>

	{#if !loaded}
		<div class="flex flex-col gap-3" data-testid="systems-loading">
			{#each [0, 1, 2, 3] as n (n)}<SkeletonBlock class="h-16 w-full rounded-xl" />{/each}
		</div>
	{:else}
		<SystemsPanel {approvals} onrefresh={refresh} {systems} />
	{/if}
</div>
