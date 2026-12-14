<script lang="ts">
	/**
	 * One installed model's own page (/models/<id>): its name, one line, what it needs and brings, and Delete. One decision on the page: delete or leave.
	 * Delete asks first, says what it frees (or that your own file stays), and is never offered for the model in use: the page says why in one sentence.
	 * Use this model (S4, docs/plans/change-model.md 3.6) is the one other action: it asks once, then the Margin app switches; it says why when it cannot.
	 * A finished download opens this page with ?use=1 (the "is ready" screen's Use this model): the same question is then asked at once.
	 */
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { modelsDownloads } from '#lib/stores/models-downloads.svelte.ts';
	import { modelsInstalled as store } from '#lib/stores/models-installed.svelte.ts';
	import { isBeingDownloaded } from '#lib/utils/models-downloads.ts';
	import UseModelButton from '#lib/components/app/models/switch/UseModelButton.svelte';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { autoAskFromHash, USE_IN_USE_WORDS, USE_UNCHECKED_WORDS } from '#lib/utils/model-switch.ts';
	import { DELETE_ACTIVE_WORDS, DELETE_DOWNLOADING_WORDS, DELETE_NEXT_WORDS, deletedWords, deleteConfirmWords, extrasWords, fitWords, IN_USE_WORDS, isActive, modelLine, sizeText, sourceWords } from '#lib/utils/models-installed.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	let { id }: { id: string } = $props();
	const autoAsk = autoAskFromHash(window.location.hash); // the app's routes are hash routes: #/models/<id>?use=1

	const model = $derived(store.data?.installed.find((m) => m.id === id));
	const inUse = $derived(model ? isActive(model, store.data?.active ?? null) : false);
	const next = $derived(model ? model.next && !inUse : false);
	const current = $derived(store.data?.installed.find((m) => m.id === store.data?.active?.id)?.label ?? store.data?.active?.model ?? 'the current model');
	const useReason = $derived(inUse ? USE_IN_USE_WORDS : model && model.source === 'catalog' && !model.verified ? USE_UNCHECKED_WORDS : '');
	const downloading = $derived(isBeingDownloaded(modelsDownloads.items, id));
	const extras = $derived(model ? extrasWords(model) : []);
	const gate = createLoadGate(() => ({ count: store.data ? 1 : 0, failed: store.loadError !== '', loaded: store.loaded }));

	let confirming = $state(false);
	let problem = $state('');

	onMount(() => {
		store.note = '';
		void store.refresh();
		modelsDownloads.start(); // a model that is being downloaded again cannot be deleted: the page knows before it asks

		return () => modelsDownloads.stop();
	});

	async function remove() {
		if (!model) return;

		const shown = model;

		confirming = false;
		problem = '';

		const result = await store.remove(model.id);

		if ('problem' in result) {
			problem = result.problem;

			return;
		}

		store.note = deletedWords(shown, result.freedBytes);
		await goto(resolve(ROUTES.MODELS));
	}
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="model-detail">
	{#if gate.view === 'error'}
		<LoadError onretry={() => gate.retry(() => store.refresh())} testid="model" what="this model" />
	{:else if gate.view === 'loading'}
		<div class="flex flex-col gap-4" data-testid="model-detail-loading">
			<SkeletonBlock class="h-5 w-40" />

			<SkeletonBlock class="h-10 w-2/3" />

			<SkeletonBlock class="h-24 w-full" />
		</div>
	{:else if !model}
		<p class="text-body-sm text-muted-foreground" data-testid="model-missing">This model is not installed any more. <a class="underline" href={resolve(ROUTES.MODELS)}>Back to Models</a></p>
	{:else}
		<nav class="text-body-sm text-muted-foreground" data-testid="model-breadcrumb">
			<a class="inline-flex min-h-11 items-center hover:text-foreground md:min-h-0" href={resolve(ROUTES.MODELS)}>Models</a>

			<span aria-hidden="true"> / </span>

			<span class="text-foreground">{model.label}</span>
		</nav>

		<div class="flex flex-col gap-1">
			<h1 class="font-serif text-display font-normal tracking-tight break-words" data-testid="model-title">{model.label}</h1>

			<p class="text-body-sm text-muted-foreground" data-testid="model-line">{modelLine(model)}</p>

			{#if inUse}<p class="text-body-sm font-medium" data-testid="model-in-use">{IN_USE_WORDS}: Margin is chatting with this model.</p>{/if}
		</div>

		<dl class="flex flex-col divide-y divide-border rounded-xl border border-border text-body-sm" data-testid="model-facts">
			<div class="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-3"><dt class="text-muted-foreground">Size on disk</dt><dd>{sizeText(model.bytes)}{model.files.length > 1 ? ` in ${model.files.length} parts` : ''}</dd></div>

			{#if fitWords(model.band)}<div class="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-3"><dt class="text-muted-foreground">On this Mac</dt><dd data-testid="model-fit">{fitWords(model.band)}</dd></div>{/if}

			{#if sourceWords(model.source)}<div class="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-3"><dt class="text-muted-foreground">Where it came from</dt><dd>{sourceWords(model.source)}</dd></div>{/if}

			{#if extras.length}<div class="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-3"><dt class="text-muted-foreground">Also brings</dt><dd>{extras.join(', ')}</dd></div>{/if}
		</dl>

		<UseModelButton {autoAsk} band={model.band ?? undefined} {current} id={model.id} label={model.label} reason={useReason} />

		<div class="flex flex-col items-start gap-2">
			<ActionButton busy={store.deleting} busyLabel="Deleting..." class="text-destructive" data-testid="model-delete" disabled={inUse || next || downloading || store.deleting} onclick={() => (confirming = true)} variant="ghost" verb="Delete" />

			{#if inUse || next || downloading}<p class="text-body-sm text-muted-foreground" data-testid="model-delete-blocked">{inUse ? DELETE_ACTIVE_WORDS : next ? DELETE_NEXT_WORDS : DELETE_DOWNLOADING_WORDS}</p>{/if}

			{#if problem}<p class="text-body-sm text-destructive" data-testid="model-delete-problem" role="alert">{problem}</p>{/if}
		</div>

		<DialogConfirmation confirmText="Delete" description={deleteConfirmWords(model)} onCancel={() => (confirming = false)} onConfirm={() => void remove()} bind:open={confirming} title="Delete {model.label}?" variant="destructive" />
	{/if}
</div>
