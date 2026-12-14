<script lang="ts">
	/**
	 * Models: the models on this Mac (GET /api/models), one row each: its name, then one line (size, how it fits this Mac, where it came from) and one status
	 * (In use). A row opens the model's own page (/models/<id>); nothing expands here. The one global summary model is the last row. Mirrors the Connectors
	 * page: a full-screen route, rows with dividers. docs/plans/change-model.md 3.8.
	 * "Get another model" opens the chooser in a window over this page (the Margin app); a download from it shows here with its own buttons, so nothing sends the person elsewhere to
	 * manage it and the chat stays usable. The summary model's row opens its own page, where "Get it" sets it up.
	 */
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import ModelDownloads from '#lib/components/app/models/installed/ModelDownloads.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { canGetModel, openGetModel } from '#lib/services/models-downloads.service.ts';
	import { modelsDownloads } from '#lib/stores/models-downloads.svelte.ts';
	import { modelsInstalled as store } from '#lib/stores/models-installed.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { IN_USE_WORDS, isActive, modelLine } from '#lib/utils/models-installed.ts';
	import { resolve } from '$app/paths';
	import ChatCircleTextIcon from 'phosphor-svelte/lib/ChatCircleTextIcon';
	import CpuIcon from 'phosphor-svelte/lib/CpuIcon';
	import { onMount } from 'svelte';

	let getProblem = $state('');
	const inApp = canGetModel();
	const summaryDownloading = $derived(modelsDownloads.visible.some((i) => i.role === 'summary'));

	onMount(() => {
		void store.refresh();

		// the chooser window closed (or a download finished while it was open): what is installed may be different now
		const again = () => void store.refresh();

		window.addEventListener('focus', again);

		return () => window.removeEventListener('focus', again);
	});

	async function getAnother() {
		getProblem = (await openGetModel()) ?? '';
	}

	const rows = $derived(store.data?.installed ?? []);
	const active = $derived(store.data?.active ?? null);
	const summary = $derived(store.data?.summary ?? null);
	const open = (id: string) => goto(`${resolve(ROUTES.MODELS)}/${encodeURIComponent(id)}`);
	const openSummary = () => goto(`${resolve(ROUTES.MODELS)}/summary`);
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="models-page">
	<div class="flex flex-col gap-1">
		<h1 class="font-serif text-display font-normal tracking-tight">Models</h1>

		<p class="text-body-sm text-muted-foreground">The models on this Mac. Margin uses one at a time.</p>
	</div>

	<div class="flex flex-col items-start gap-2">
		{#if inApp}
			<ActionButton data-testid="models-get" onclick={() => void getAnother()} variant="default" verb="Get another model" />
		{:else}
			<p class="text-body-sm text-muted-foreground" data-testid="models-get-browser">Get another model from the Margin app.</p>
		{/if}

		{#if getProblem}<p class="text-body-sm text-destructive" data-testid="models-get-problem" role="alert">{getProblem}</p>{/if}
	</div>

	<ModelDownloads />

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

			<HomeRow data={{ 'data-summary': summary ? (summary.present ? 'set-up' : 'missing') : 'not-set-up' }} icon={ChatCircleTextIcon} onopen={openSummary} status={summaryDownloading ? { dot: 'starting', text: 'Downloading', tone: 'quiet' } : undefined} subtitle={summary ? (summary.present ? 'Set up' : 'The file is missing') : 'Not set up'} testid="summary-row" title="Summary model" wrapTitle />
		</div>
	</Loadable>
</div>
