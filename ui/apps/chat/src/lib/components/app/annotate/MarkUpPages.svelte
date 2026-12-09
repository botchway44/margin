<script lang="ts">
	/** Page and zoom for a file with pages: Previous, "Page 2 of 3 (2 marks)", Next, and the zoom. Marks are fractions of the page, so zoom never moves them. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ANNOTATE_ZOOM_STEPS } from '#lib/constants/annotate.constants.ts';
	import CaretLeftIcon from 'phosphor-svelte/lib/CaretLeftIcon';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import MagnifyingGlassMinusIcon from 'phosphor-svelte/lib/MagnifyingGlassMinusIcon';
	import MagnifyingGlassPlusIcon from 'phosphor-svelte/lib/MagnifyingGlassPlusIcon';

	interface Props {
		page: number;
		count: number;
		/** marks on this page */
		here: number;
		zoom: number;
		onpage: (page: number) => void;
		onzoom: (zoom: number) => void;
	}

	let { count, here, onpage, onzoom, page, zoom }: Props = $props();
	const at = $derived(Math.max(0, ANNOTATE_ZOOM_STEPS.findIndex((z) => z === zoom)));
</script>

<div
	class="flex items-center gap-1 overflow-x-auto border-b border-border bg-background px-2 py-1"
	data-testid="markup-pages"
>
	<Button
		aria-label="Previous page"
		class="min-h-11 min-w-11 shrink-0"
		data-testid="markup-page-prev"
		disabled={page <= 1}
		onclick={() => onpage(page - 1)}
		size="sm"
		variant="ghost"><CaretLeftIcon size={18} /></Button
	>

	<span class="shrink-0 px-1 text-body-sm" data-testid="markup-page-label">
		Page {page} of {count}{here > 0 ? ` (${here} ${here === 1 ? 'mark' : 'marks'})` : ''}
	</span>

	<Button
		aria-label="Next page"
		class="min-h-11 min-w-11 shrink-0"
		data-testid="markup-page-next"
		disabled={page >= count}
		onclick={() => onpage(page + 1)}
		size="sm"
		variant="ghost"><CaretRightIcon size={18} /></Button
	>

	<span class="flex-1"></span>

	<Button
		aria-label="Zoom out"
		class="min-h-11 min-w-11 shrink-0"
		data-testid="markup-zoom-out"
		disabled={at <= 0}
		onclick={() => onzoom(ANNOTATE_ZOOM_STEPS[at - 1])}
		size="sm"
		variant="ghost"><MagnifyingGlassMinusIcon size={18} /></Button
	>

	<span class="w-12 shrink-0 text-center text-body-sm" data-testid="markup-zoom-label"
		>{Math.round(zoom * 100)}%</span
	>

	<Button
		aria-label="Zoom in"
		class="min-h-11 min-w-11 shrink-0"
		data-testid="markup-zoom-in"
		disabled={at >= ANNOTATE_ZOOM_STEPS.length - 1}
		onclick={() => onzoom(ANNOTATE_ZOOM_STEPS[at + 1])}
		size="sm"
		variant="ghost"><MagnifyingGlassPlusIcon size={18} /></Button
	>
</div>
