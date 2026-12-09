<script lang="ts">
	/** THE "Mark up" button every picture viewer shows (one component, so every viewer says it the same way). */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { annotateStore, type Surface } from '#lib/stores/annotate.svelte.ts';
	import { imageSurface, type ImageSurfaceInput } from '#lib/utils/annotate/surface-image.ts';
	import PencilSimpleLineIcon from 'phosphor-svelte/lib/PencilSimpleLineIcon';

	interface Props {
		/** a picture to mark... */
		image?: ImageSurfaceInput;
		/** ...or any other surface (a PDF), made when the button is pressed so it starts on the page then on screen */
		surface?: () => Surface;
		class?: string;
		variant?: 'ghost' | 'secondary';
		/** runs first, e.g. closing the viewer that sits under the layer */
		onbefore?: () => void;
	}

	let { class: className = '', image, onbefore, surface, variant = 'secondary' }: Props = $props();

	function open() {
		onbefore?.();
		
		if (surface) annotateStore.open(surface());
		else if (image) annotateStore.open(imageSurface(image));
	}
</script>

<Button
	class="min-h-11 shrink-0 gap-1.5 {className}"
	data-testid="markup-open"
	onclick={open}
	size="sm"
	{variant}
>
	<PencilSimpleLineIcon size={16} />Mark up
</Button>
