<script lang="ts">
	/** Settings > Tools: which engine the model's web search uses. Two inputs and a button; the Brave key is write-only. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Input } from '@ggml-org/llama-ui/ui/input';
	import { Label } from '@ggml-org/llama-ui/ui/label';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import {
		engineLine,
		getSearchConfig,
		ownUrlError,
		removeBraveKey,
		saveBraveKey,
		saveOwnUrl,
		type SearchConfig,
		startLocalSearch	} from '#lib/services/search.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import { onMount } from 'svelte';

	let config = $state<SearchConfig | null>(null);
	let own = $state('');
	let key = $state('');
	let message = $state('');
	let isError = $state(false);
	let busy = $state(false);
	const desktop = typeof window !== 'undefined' && Boolean(window.desktop?.services);
	const ownProblem = $derived(ownUrlError(own));

	async function act(work: () => Promise<SearchConfig | null>, done: string) {
		busy = true;
		isError = false;
		message = '';

		try {
			config = (await work()) ?? config;
			message = done;
		} catch (error) {
			isError = true;
			message = describeError(error);
		}

		busy = false;
	}

	async function load() {
		try {
			config = await getSearchConfig();
			own = config.own;
		} catch (error) {
			isError = true;
			message = describeError(error);
		}
	}

	async function startLocal() {
		busy = true;
		isError = false;
		message = 'Starting... the first start downloads about 150 MB.';

		const error = await startLocalSearch();

		isError = error !== null;
		message = error ?? 'Local search is running.';
		busy = false;
		await load();
	}

	onMount(load);
</script>

<section class="space-y-3 rounded-lg bg-muted/50 p-3" data-testid="search-engine">
	<div class="flex items-center gap-2">
		<GlobeIcon size={18} />

		<h3 class="text-body-sm font-medium">Search engine</h3>
	</div>

	{#if config}
		<p class="text-body-sm text-muted-foreground" data-testid="search-engine-line">{engineLine(config.engine)}</p>
	{:else}
		<div class="flex h-5 items-center" data-testid="search-engine-loading"><SkeletonBlock class="h-4 w-64 max-w-full" /></div>
	{/if}

	{#if desktop}
		<Button data-testid="search-start-local" disabled={busy || config?.localRunning === true} onclick={() => void startLocal()} size="sm" variant="secondary">
			{config?.localRunning ? 'Local search is running' : 'Start local search'}
		</Button>
	{/if}

	<div class="space-y-1">
		<Label class="text-label" for="search-own">Your own SearXNG address</Label>

		<div class="flex gap-2">
			<Input bind:value={own} data-testid="search-own" id="search-own" placeholder="http://localhost:8080" />

			<Button disabled={busy || ownProblem !== null || own.trim() === (config?.own ?? '')} onclick={() => void act(() => saveOwnUrl(own), 'Saved.')} size="sm" variant="secondary">Save</Button>
		</div>

		{#if ownProblem}
			<p class="text-caption text-destructive">{ownProblem}</p>
		{/if}
	</div>

	<div class="space-y-1">
		<Label class="text-label" for="search-brave">Brave API key</Label>

		{#if config?.braveConfigured}
			<div class="flex items-center gap-2" data-testid="search-brave-saved">
				<span class="text-body-sm">Saved</span>

				<ActionButton disabled={busy} onclick={() => void act(removeBraveKey, 'Removed.')} variant="ghost" verb="Remove" />
			</div>
		{:else}
			<div class="flex gap-2">
				<Input bind:value={key} autocomplete="off" data-testid="search-brave" id="search-brave" type="password" />

				<Button
					disabled={busy || key.trim().length < 8}
					onclick={() =>
						void act(async () => {
							const saved = await saveBraveKey(key);

							key = '';

							return saved;
						}, 'Saved.')}
					size="sm"
					variant="secondary"
				>
					Save
				</Button>
			</div>
		{/if}
	</div>

	{#if message}
		<p class="text-caption {isError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="search-engine-message">{message}</p>
	{/if}
</section>
