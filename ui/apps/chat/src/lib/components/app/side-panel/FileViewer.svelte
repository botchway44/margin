<script lang="ts">
	/** One file the assistant made, shown in full: a picture as itself, text as text (nothing in it can run). */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import MarkUpButton from '#lib/components/app/annotate/MarkUpButton.svelte';
	import TextMark from '#lib/components/app/annotate/TextMark.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
	import { type ArtifactRow, artifactUrl } from '#lib/services/home.service.ts';
	import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import ArrowSquareOutIcon from 'phosphor-svelte/lib/ArrowSquareOutIcon';

	interface Props {
		file: ArtifactRow;
		onback: () => void;
	}

	let { file, onback }: Props = $props();
	let text = $state<string | null>(null);
	let loading = $state(true);
	/** the store did not answer (or not in time): an error with Retry, not "too big or not text" */
	let failed = $state(false);

	function read(path: string) {
		text = null;
		failed = false;
		loading = true;

		void fetch(artifactUrl(path), { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) })
			.then((r) => (r.ok ? r.text() : null))
			.then((t) => {
				if (file.path === path) text = t;
			})
			.catch(() => {
				if (file.path === path) failed = true;
			})
			.finally(() => {
				if (file.path === path) loading = false;
			});
	}

	$effect(() => {
		const path = file.path;

		text = null;
		failed = false;
		loading = true;

		if (file.kind === 'image' || file.size > 1024 * 1024 || file.name.endsWith('.pdf')) {
			loading = false;

			return;
		}

		read(path);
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

		{#if file.kind === 'image'}
			<MarkUpButton image={{ kindLabel: 'a file in Margin', name: file.name, source: file.path, url: artifactUrl(file.path) }} variant="ghost" />
		{/if}

		<Button aria-label="Open the file in a new window" onclick={() => window.open(artifactUrl(file.path), '_blank', 'noopener')} size="sm" variant="ghost"><ArrowSquareOutIcon size={16} /></Button>
	</div>

	<div class="min-h-0 flex-1 overflow-auto">
		{#if file.kind === 'image'}
			<img alt={file.name} class="mx-auto max-w-full p-3" src={artifactUrl(file.path)} />
		{:else if loading}
			<SkeletonText class="p-3" lineClass="h-[1.1rem]" lines={8} />
		{:else if failed}
			<div class="p-3"><LoadError back={false} onretry={() => read(file.path)} testid="file" what="this file" /></div>
		{:else if text !== null}
			<TextMark name={file.name} path={file.path} {text} />
		{:else}
			<p class="p-3 text-body-sm text-muted-foreground">This file is too big or not text. Use the button at the top right to open it.</p>
		{/if}
	</div>
</div>
