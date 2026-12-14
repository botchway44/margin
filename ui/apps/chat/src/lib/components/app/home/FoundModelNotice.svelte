<script lang="ts">
	/**
	 * Home's one-time notice for a model Margin picked by itself (docs/plans/change-model.md B1): nobody chose it, run.sh loaded the first model file it found on this Mac.
	 * One sentence and one button (Models). Clicking the button or closing the notice dismisses it for good; that is kept in the app's settings file (appStorage), never the browser.
	 * The store decides what is "found": `active.chosen` is false and the entry's source is `found` (GET /api/models); this component never reads a file.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { FOUND_MODEL_NOTICE_DISMISSED_KEY, ROUTES } from '#lib/constants/index.ts';
	import { appStorage } from '#lib/services/app-storage.ts';
	import { modelsStateStore } from '#lib/stores/models-state.svelte.ts';
	import { modelsInstalled } from '#lib/stores/models-installed.svelte.ts';
	import { foundModelNotice } from '#lib/utils/models-installed.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { onMount } from 'svelte';

	let dismissed = $state(appStorage.getItem(FOUND_MODEL_NOTICE_DISMISSED_KEY) === 'true');

	onMount(() => {
		if (!dismissed) void modelsInstalled.refresh();
	});

	// one notice at a time: while Margin has no working model, the setup notice above is the only thing said
	const notice = $derived(dismissed || modelsStateStore.reason ? null : foundModelNotice(modelsInstalled.data));

	function dismiss() {
		dismissed = true;
		appStorage.setItem(FOUND_MODEL_NOTICE_DISMISSED_KEY, 'true');
	}

	function openModels() {
		dismiss();
		void goto(resolve(ROUTES.MODELS));
	}
</script>

{#if notice}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-muted px-4 py-2 text-body-sm" data-testid="found-model-notice" role="status">
		<span class="min-w-0 flex-1 basis-60">Margin is using {notice.label}, found on this Mac.</span>

		<Button class="max-lg:min-h-11" data-testid="found-model-open" onclick={openModels} size="sm" variant="secondary">Models</Button>

		<button aria-label="Close this notice" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground lg:size-9" data-testid="found-model-close" onclick={dismiss} type="button"><XIcon size={16} /></button>
	</div>
{/if}
