<script lang="ts">
	import MarkUpButton from '#lib/components/app/annotate/MarkUpButton.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { deviceStore } from '#lib/stores/device.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { page } from '$app/state';
	import SidebarSimpleIcon from 'phosphor-svelte/lib/SidebarSimpleIcon';

	interface Props {
		currentItem: { name?: string } | null;
		displayPreview: string | undefined;
	}

	let { currentItem, displayPreview }: Props = $props();

	// the panel (and so Area and Draw) exists from 768 px; a phone has no panel to open it in
	function openInPanel() {
		if (!displayPreview) return;

		document.dispatchEvent(new CustomEvent('chat-attachments-close'));
		sidePanel.openDoc({ chat: askTarget(chatIdOnPage(page.route.id, page.params.id)).key, kind: 'image', name: currentItem?.name || 'picture', url: displayPreview });
	}
</script>

{#if displayPreview}
	<div class="flex flex-1 flex-col items-center justify-center gap-3">
		<img
			alt={currentItem?.name || 'preview'}
			class="max-h-[70vh] max-w-[80vw] rounded-lg object-contain shadow-(--elevation-raised)"
			src={displayPreview}
		/>

		<div class="flex flex-wrap items-center justify-center gap-2">
			{#if !deviceStore.isMobile}
				<!-- Area and Draw: the picture opens in the side panel, where a part of it can be asked about in the chat -->
				<Button class="min-h-11 shrink-0 gap-1.5" data-testid="open-in-side-panel" onclick={openInPanel} size="sm" variant="secondary">
					<SidebarSimpleIcon aria-hidden="true" size={16} />Open in side panel
				</Button>
			{/if}

			<!-- the viewer closes first: the Mark up layer takes the whole window -->
			<MarkUpButton
				image={{ kindLabel: 'an image in this chat', name: currentItem?.name || 'picture', url: displayPreview }}
				onbefore={() => document.dispatchEvent(new CustomEvent('chat-attachments-close'))}
			/>
		</div>
	</div>
{/if}
