<script lang="ts">
	/**
	 * Models: the models on this Mac (GET /api/models), one row each: its name, then one line (size, how it fits this Mac, where it came from) and one status
	 * (In use). A row opens the model's own page (/models/<id>); nothing expands here. The one global summary model is the last row. Mirrors the Connectors
	 * page: a full-screen route, rows with dividers. docs/plans/change-model.md 3.8.
	 */
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { modelsInstalled as store } from '#lib/stores/models-installed.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { IN_USE_WORDS, isActive, modelLine } from '#lib/utils/models-installed.ts';
	import { resolve } from '$app/paths';
	import ChatCircleTextIcon from 'phosphor-svelte/lib/ChatCircleTextIcon';
	import CpuIcon from 'phosphor-svelte/lib/CpuIcon';
	import { onMount } from 'svelte';

	onMount(() => void store.refresh());

	const rows = $derived(store.data?.installed ?? []);
	const active = $derived(store.data?.active ?? null);
	const summary = $derived(store.data?.summary ?? null);
	const open = (id: string) => goto(`${resolve(ROUTES.MODELS)}/${encodeURIComponent(id)}`);
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="models-page">
	<div class="flex flex-col gap-1">
		<h1 class="font-serif text-display font-normal tracking-tight">Models</h1>

		<p class="text-body-sm text-muted-foreground">The models on this Mac. Margin uses one at a time.</p>
	</div>

	{#if store.note}<p class="-mt-3 rounded-lg bg-muted p-3 text-body-sm" data-testid="models-note" role="status">{store.note}</p>{/if}

	<Loadable back={false} onretry={() => store.refresh()} state={{ count: store.data ? 1 : 0, failed: store.loadError !== '', loaded: store.loaded }} testid="models" what="the models">
		{#snippet skeleton()}<SkeletonRows count={3} gapClass="gap-0" rowClass="h-[4.6rem] rounded-none border-b border-border" />{/snippet}

		<div class="flex min-w-0 flex-col" data-testid="models-list">
			{#each rows as model (model.id)}
				{@const inUse = isActive(model, active)}

				<HomeRow data={{ 'data-model': model.id, 'data-in-use': String(inUse) }} icon={CpuIcon} onopen={() => open(model.id)} status={inUse ? { dot: 'running', text: IN_USE_WORDS, tone: 'good' } : undefined} subtitle={modelLine(model)} testid="model-row" title={model.label} wrapTitle />
			{:else}
				<p class="py-3 text-body-sm text-muted-foreground" data-testid="models-empty">No models are installed yet.</p>
			{/each}

			<HomeRow icon={ChatCircleTextIcon} subtitle={summary ? (summary.present ? summary.file : `${summary.file} is missing`) : 'Not set up'} testid="summary-row" title="Summary model" wrapTitle />
		</div>
	</Loadable>
</div>
