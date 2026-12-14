<script lang="ts">
	/** A picture attached in a chat, opened in the Files tab (docs/plans/select-and-ask.md 3.7): the same picture viewer as a file, so Area and Draw work on it. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import AskPictureView from '#lib/components/app/ask/AskPictureView.svelte';
	import type { PanelDoc } from '#lib/stores/side-panel.svelte.ts';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';

	interface Props {
		doc: PanelDoc;
		onback: () => void;
	}

	let { doc, onback }: Props = $props();
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="attachment-viewer">
	<div class="flex items-center gap-2 border-b border-border px-3 py-2">
		<Button aria-label="Back to the files" class="max-[768px]:min-h-11 max-[768px]:min-w-11" onclick={onback} size="sm" variant="ghost"><ArrowLeftIcon size={16} /></Button>

		<div class="min-w-0 flex-1">
			<div class="truncate text-body-sm font-medium">{doc.name}</div>

			<div class="truncate text-caption text-muted-foreground">An attachment in this chat</div>
		</div>
	</div>

	<div class="min-h-0 flex-1 overflow-auto">
		{#key doc.url}
			<AskPictureView alt={doc.name} surface={{ from: 'attachment', title: doc.name, where: '' }} url={doc.url} />
		{/key}
	</div>
</div>
