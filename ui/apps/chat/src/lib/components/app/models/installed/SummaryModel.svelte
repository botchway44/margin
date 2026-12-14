<script lang="ts">
	/**
	 * The summary model's own page (/models/summary): the ONE small model that writes chat summaries for every chat model (docs/plans/change-model.md 3.3, decision Q4). One decision here: get it, or
	 * nothing. Changing the chat model never touches it. "Get it" downloads it in the background (the chat stays usable) with its bar and buttons on this page; Margin starts using it the next time
	 * the chat model starts. A Mac with too little memory or room is told why instead of being offered a button that would be refused.
	 */
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import ModelDownloads from '#lib/components/app/models/installed/ModelDownloads.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { modelsDownloads as store } from '#lib/stores/models-downloads.svelte.ts';
	import { modelsInstalled } from '#lib/stores/models-installed.svelte.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { sizeText } from '#lib/utils/models-installed.ts';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	const summary = $derived(store.summary);
	const downloading = $derived(store.visible.some((i) => i.role === 'summary'));
	const gate = createLoadGate(() => ({ count: summary ? 1 : 0, failed: false, loaded: store.loaded }));

	onMount(() => {
		store.start();
		void modelsInstalled.refresh();

		return () => store.stop();
	});

	const lines: Record<string, string> = {
		available: 'Not set up yet.',
		downloading: 'Downloading now.',
		installed: 'Set up. Margin uses it for summaries once the chat model next starts.',
		unavailable: ''
	};
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="summary-model">
	<nav class="text-body-sm text-muted-foreground">
		<a class="inline-flex min-h-11 items-center hover:text-foreground md:min-h-0" href={resolve(ROUTES.MODELS)}>Models</a>

		<span aria-hidden="true"> / </span>

		<span class="text-foreground">Summary model</span>
	</nav>

	<div class="flex flex-col gap-1">
		<h1 class="font-serif text-display font-normal tracking-tight">Summary model</h1>

		<p class="text-body-sm text-muted-foreground">A small model that writes the summaries of your chats. Margin uses this one with every chat model, so changing the chat model never changes it.</p>
	</div>

	{#if gate.view === 'error'}
		<LoadError onretry={() => gate.retry(() => store.refreshSummary())} testid="summary" what="the summary model" />
	{:else if gate.view === 'loading'}
		<SkeletonBlock class="h-24 w-full" />
	{:else if !summary}
		<p class="text-body-sm text-muted-foreground" data-testid="summary-none">This version of Margin has no summary model to get.</p>
	{:else}
		<div class="flex flex-col items-start gap-2" data-state={summary.state} data-testid="summary-state">
			<p class="text-body-sm" data-testid="summary-line">{summary.words || lines[summary.state]}</p>

			{#if summary.state === 'available' && !downloading}
				<ActionButton data-testid="summary-get" disabled={store.busy} onclick={() => void store.getSummary(summary.id)} variant="default" verb="Get it" label="Get it ({sizeText(summary.bytes)})" />
			{/if}

			{#if store.problem && !downloading}<p class="text-body-sm text-destructive" data-testid="summary-problem" role="alert">{store.problem}</p>{/if}
		</div>

		<ModelDownloads role="summary" />
	{/if}
</div>
