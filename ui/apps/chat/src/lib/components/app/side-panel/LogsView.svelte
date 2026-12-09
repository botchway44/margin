<script lang="ts">
	/** The servers' logs, read in the app (the last lines, refreshed every few seconds): the store, the model, the control panel. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
	import { STORE_URL } from '#lib/services/remote-db.ts';
	import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';
	import FolderOpenIcon from 'phosphor-svelte/lib/FolderOpenIcon';
	import { onDestroy, onMount } from 'svelte';

	const FILES = [
		{ id: 'store', label: 'Chat store' },
		{ id: 'model', label: 'Chat model' },
		{ id: 'services', label: 'Control panel' }
	];

	let file = $state('store');
	let lines = $state<string[] | null>(null);
	let error = $state('');
	let follow = $state(true);
	let box: HTMLPreElement | undefined = $state();
	let timer: ReturnType<typeof setInterval> | undefined;
	const desktop = typeof window !== 'undefined' ? window.desktop : undefined;

	async function load() {
		try {
			const response = await fetch(`${STORE_URL}/api/logs/tail?file=${file}&lines=400`, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
			const data: { lines?: string[]; error?: string } = await response.json();

			lines = data.lines ?? [];
			error = response.ok ? '' : String(data.error ?? response.status);
		} catch {
			error = 'The chat store is not running, so the logs cannot be read here. Use "Open the folder".';
		}

		if (follow) requestAnimationFrame(() => box && (box.scrollTop = box.scrollHeight));
	}

	onMount(() => {
		void load();
		timer = setInterval(() => void load(), 3000);
	});
	onDestroy(() => clearInterval(timer));
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="logs-view">
	<div class="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
		{#each FILES as f (f.id)}
			<button class="rounded-md px-2.5 py-1 text-body-sm {file === f.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}" onclick={() => { file = f.id; lines = null; void load(); }} type="button">{f.label}</button>
		{/each}

		<span class="flex-1"></span>

		<label class="flex items-center gap-1 text-caption text-muted-foreground"><input bind:checked={follow} type="checkbox" /> Follow</label>

		{#if desktop?.services}
			<Button onclick={() => desktop?.services?.run('open', { name: 'logs' }).catch(() => {})} size="sm" variant="ghost"><FolderOpenIcon size={16} /> Folder</Button>
		{/if}
	</div>

	{#if error && lines !== null}<p class="px-3 pt-2 text-caption text-destructive">{error}</p>{/if}

	{#if lines === null && error}
		<div class="p-3"><LoadError back={false} onretry={() => void load()} testid="logs" what="the logs" /></div>
	{:else if lines === null}
		<div aria-busy="true" class="min-h-0 flex-1 p-3" data-testid="logs-loading"><SkeletonText lineClass="h-[0.9rem]" lines={10} /></div>
	{:else}
		<pre bind:this={box} class="min-h-0 flex-1 overflow-auto p-3 font-mono text-caption-sm leading-relaxed whitespace-pre-wrap" data-testid="logs-lines">{lines.length ? lines.join('\n') : 'Nothing written yet.'}</pre>
	{/if}
</div>
