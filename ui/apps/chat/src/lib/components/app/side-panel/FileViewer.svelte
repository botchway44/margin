<script lang="ts">
	/** One file the assistant made, shown in full: a picture as itself, text as text (nothing in it can run). */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { type ArtifactRow, artifactUrl } from '#lib/services/home.service.ts';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import ArrowSquareOutIcon from 'phosphor-svelte/lib/ArrowSquareOutIcon';

	interface Props {
		file: ArtifactRow;
		onback: () => void;
	}

	let { file, onback }: Props = $props();
	let text = $state<string | null>(null);
	let loading = $state(true);

	$effect(() => {
		const path = file.path;

		text = null;
		loading = true;

		if (file.kind === 'image' || file.size > 1024 * 1024 || file.name.endsWith('.pdf')) {
			loading = false;

			return;
		}

		void fetch(artifactUrl(path))
			.then((r) => (r.ok ? r.text() : null))
			.then((t) => {
				if (file.path === path) text = t;
			})
			.catch(() => (text = null))
			.finally(() => (loading = false));
	});

	function size(bytes: number): string {
		return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
	}
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="artifact-viewer">
	<div class="flex items-center gap-2 border-b border-border px-3 py-2">
		<Button aria-label="Back to the files" onclick={onback} size="sm" variant="ghost"><ArrowLeftIcon size={16} /></Button>

		<div class="min-w-0 flex-1">
			<div class="truncate text-body-sm font-medium">{file.name}</div>

			<div class="truncate text-caption text-muted-foreground">{file.path} · {size(file.size)}</div>
		</div>

		<Button aria-label="Open the file in a new window" onclick={() => window.open(artifactUrl(file.path), '_blank', 'noopener')} size="sm" variant="ghost"><ArrowSquareOutIcon size={16} /></Button>
	</div>

	<div class="min-h-0 flex-1 overflow-auto">
		{#if file.kind === 'image'}
			<img alt={file.name} class="mx-auto max-w-full p-3" src={artifactUrl(file.path)} />
		{:else if loading}
			<p class="p-3 text-body-sm text-muted-foreground">Loading...</p>
		{:else if text !== null}
			<pre class="p-3 font-mono text-caption leading-relaxed whitespace-pre-wrap">{text}</pre>
		{:else}
			<p class="p-3 text-body-sm text-muted-foreground">This file is too big or not text. Use the button at the top right to open it.</p>
		{/if}
	</div>
</div>
