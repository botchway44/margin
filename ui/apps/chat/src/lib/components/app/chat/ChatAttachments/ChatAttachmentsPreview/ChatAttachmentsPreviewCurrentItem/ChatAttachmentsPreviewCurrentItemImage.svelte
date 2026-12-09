<script lang="ts">
	import MarkUpButton from '#lib/components/app/annotate/MarkUpButton.svelte';

	interface Props {
		currentItem: { name?: string } | null;
		displayPreview: string | undefined;
	}

	let { currentItem, displayPreview }: Props = $props();
</script>

{#if displayPreview}
	<div class="flex flex-1 flex-col items-center justify-center gap-3">
		<img
			alt={currentItem?.name || 'preview'}
			class="max-h-[70vh] max-w-[80vw] rounded-lg object-contain shadow-(--elevation-raised)"
			src={displayPreview}
		/>

		<!-- the viewer closes first: the Mark up layer takes the whole window -->
		<MarkUpButton
			image={{ kindLabel: 'an image in this chat', name: currentItem?.name || 'picture', url: displayPreview }}
			onbefore={() => document.dispatchEvent(new CustomEvent('chat-attachments-close'))}
		/>
	</div>
{/if}
