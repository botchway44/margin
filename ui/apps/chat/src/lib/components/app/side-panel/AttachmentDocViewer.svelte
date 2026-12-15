<script lang="ts">
	/** A picture or a PDF attached in a chat, opened in the Files tab (docs/plans/select-and-ask.md 3.7, docs/plans/chat-pdf-in-panel.md): the same viewer as a file, so words, Area and Draw work on it. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import AskPictureView from '#lib/components/app/ask/AskPictureView.svelte';
	import PdfViewer from '#lib/components/app/side-panel/PdfViewer.svelte';
	import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
	import type { PanelDoc } from '#lib/stores/side-panel.svelte.ts';
	import { clampPdfDpi } from '#lib/utils/pdf-dpi.ts';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import { onMount } from 'svelte';

	interface Props {
		doc: PanelDoc;
		onback: () => void;
	}

	let { doc, onback }: Props = $props();
	let root = $state<HTMLDivElement>();

	// opened from a dialog that has just closed: focus lands on Back, so a keyboard or screen-reader user arrives in the panel
	onMount(() => root?.querySelector<HTMLElement>('[data-testid=attachment-back]')?.focus());
</script>

<div bind:this={root} class="flex h-full min-h-0 flex-col" data-testid="attachment-viewer">
	<div class="flex items-center gap-2 border-b border-border px-3 py-2">
		<Button aria-label="Back to the files" class="max-[768px]:min-h-11 max-[768px]:min-w-11" data-testid="attachment-back" onclick={onback} size="sm" variant="ghost"><ArrowLeftIcon size={16} /></Button>

		<div class="min-w-0 flex-1">
			<div class="truncate text-body-sm font-medium">{doc.name}</div>

			<div class="truncate text-caption text-muted-foreground">An attachment in this chat</div>
		</div>
	</div>

	{#if doc.kind === 'pdf'}
		<div class="min-h-0 flex-1">
			<!-- the file is closed with the viewer (its slot), and an attachment never has marks from the Mark up layer -->
			{#key doc.key}
				<PdfViewer ask={{ dpi: clampPdfDpi(settingsStore.config.pdfDpi), from: 'attachment', name: doc.name, path: doc.key, size: doc.size }} bytes={doc.bytes} markKey={doc.key} />
			{/key}
		</div>
	{:else}
		<div class="min-h-0 flex-1 overflow-auto">
			{#key doc.url}
				<AskPictureView alt={doc.name} surface={{ from: 'attachment', title: doc.name, where: '' }} url={doc.url} />
			{/key}
		</div>
	{/if}
</div>
