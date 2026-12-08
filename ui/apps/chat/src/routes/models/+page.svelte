<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import ModelsManager from '#lib/components/app/models/ModelsManager/ModelsManager.svelte';
	import { APP_NAME, DISCOVER_ICON } from '#lib/constants/index.ts';
	import { modelsStore, uiStore } from '#lib/stores/index.ts';
	import { onMount } from 'svelte';

	/** the first look at the list has finished (so "No models yet" is only ever said after it); a list already held counts */
	let attempted = $state(modelsStore.models.length > 0);

	// a direct load lands here before any chat has listed the models, and the root
	// layout fetches the router details once that list arrives. An already loaded
	// list only needs the router fetch as a sync point (a no-op outside router mode)
	async function load(): Promise<void> {
		try {
			await modelsStore.fetch();
		} catch (error) {
			console.error('Unable to load models:', error);
		} finally {
			attempted = true;
		}
	}

	onMount(() => {
		if (modelsStore.models.length > 0) {
			void modelsStore.fetchRouterModels();

			return;
		}

		void load();
	});
</script>

<svelte:head>
	<title>Models - {APP_NAME}</title>
</svelte:head>

<div
	class="mx-auto flex h-(--app-h) w-full max-w-7xl flex-col gap-6 px-4 pt-(--page-top) md:px-8 md:pt-6"
>
	<div class="flex items-start gap-4">
		<div class="flex min-w-0 flex-col gap-1">
			<h1 class="text-heading tracking-tight">Models</h1>

			<p class="text-body-sm text-muted-foreground">
				Load, configure and remove the models this server can run.
			</p>
		</div>

		{#if uiStore.isDiscoverEnabled}
			<Button
				class="ml-auto shrink-0 gap-1.5"
				onclick={() => uiStore.openModelsDiscover()}
				size="sm"
				variant="tertiary"
			>
				<DISCOVER_ICON class="size-icon-md" />

				Discover Models
			</Button>
		{/if}
	</div>

	<Loadable
		onretry={load}
		state={{ count: modelsStore.models.length, failed: attempted && modelsStore.error !== null, loaded: attempted }}
		testid="models"
		what="the models"
	>
		{#snippet skeleton()}<SkeletonRows count={6} rowClass="h-14 rounded-lg" />{/snippet}

		<ModelsManager class="min-h-0" />
	</Loadable>
</div>
