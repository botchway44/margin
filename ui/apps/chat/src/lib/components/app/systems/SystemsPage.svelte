<script lang="ts">
	/**
	 * The Systems page: the full control panel for the parts of the app (the model's activity, the chat model, the chat store,
	 * the sandbox, traces, web search, approvals, logs). It is the whole panel Home used to carry, unchanged; Home keeps one
	 * compact row that links here.
	 */
	import SystemsPanel from './SystemsPanel.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import type { HomeSnapshot } from '#lib/services/home.service.ts';
	import { loadHomeCached } from '#lib/services/home-cache.ts';
	import { type SystemsState,systemsStatus } from '#lib/services/systems.service.ts';
	import { modelActivity } from '#lib/stores/model-activity.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { onDestroy, onMount } from 'svelte';

	let systems = $state<SystemsState | null>(null);
	let approvals = $state<HomeSnapshot['approvals'] | undefined>();
	let loaded = $state(false);
	/** reading Home threw (it normally answers with parts missing instead) */
	let failed = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;
	let stopWatching: (() => void) | undefined;

	async function refresh() {
		try {
			const [status, snap] = await Promise.all([systemsStatus().catch(() => null), loadHomeCached()]);

			// this page is where "the store is down" is SHOWN, so a store that does not answer is content here, not an error
			systems = status;
			approvals = snap.approvals;
			failed = false;
			loaded = true;
		} catch {
			failed = true;
		}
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

	<Loadable onretry={refresh} state={{ count: loaded ? 1 : 0, failed, loaded }} testid="systems" what="the systems">
		{#snippet skeleton()}<SkeletonRows count={1} gapClass="gap-3" rowClass="h-[11.125rem] rounded-xl" />

			<SkeletonRows class="mt-2" count={4} gapClass="gap-0" rowClass="h-[6.3rem] rounded-none max-md:h-[9.8rem]" />{/snippet}

		<SystemsPanel {approvals} onrefresh={refresh} {systems} />
	</Loadable>
</div>
