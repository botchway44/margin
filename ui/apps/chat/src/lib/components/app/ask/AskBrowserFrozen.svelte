<script lang="ts">
	/**
	 * The live page frozen into a picture, inside the panel (docs/plans/select-and-ask.md 3.8): the desktop app took the picture (and refused on a page with a
	 * password box) and hid the live view in place, so this covers exactly the area the page had. The person picks an area, draws, or asks about the whole page
	 * with the same tools as any picture (AskPictureView); the words under a box come from the page, asked at that moment. **Done**, Escape or leaving the tab
	 * lets the live page come back, never reloaded. Markers show only while it is frozen: a native view cannot be drawn over.
	 */
	import AskPictureView from '#lib/components/app/ask/AskPictureView.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { wordsUnderBox } from '#lib/services/ask-browser.service.ts';
	import type { BrowserBridge, CapturedPage } from '#lib/utils/annotate/browser-surface.ts';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import { onDestroy, onMount } from 'svelte';

	interface Props {
		picture: Extract<CapturedPage, { kind: 'picture' }>;
		tab: number;
		bridge: BrowserBridge;
		/** Area opens on the Area tool; the whole page opens on Select */
		startOn: 'area' | 'select';
		/** a password box showed up after the picture: nothing was taken */
		onpassword: () => void;
		/** the page moved after the picture was taken: nothing was taken, and the frozen picture is no longer of this page */
		onchanged: () => void;
		ondone: () => void;
	}

	let { bridge, onchanged, ondone, onpassword, picture, startOn, tab }: Props = $props();
	let root = $state<HTMLElement>();
	// one address for the picture (a new frozen picture is a new instance: LiveBrowser keys it); given back when this goes away
	// svelte-ignore state_referenced_locally
	const url = URL.createObjectURL(picture.png);
	const label = $derived(picture.title || picture.url || 'Web page');
	const surface = $derived({ from: 'web' as const, title: label, where: picture.url });
	const words = $derived(wordsUnderBox(bridge, tab, picture.size, { changed: onchanged, password: onpassword }));

	onMount(() => root?.focus());
	onDestroy(() => URL.revokeObjectURL(url));

	// Escape closes unless the stage used it (it stops it when it cancels a box or a drawing)
	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;

		event.preventDefault();
		ondone();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div bind:this={root} aria-label="{label}, frozen" class="absolute inset-0 z-10 flex min-h-0 flex-col bg-background outline-none" data-testid="ask-browser-frozen" {onkeydown} role="group" tabindex="-1">
	<div class="flex items-center gap-2 border-b border-border px-3 py-1">
		<p class="min-w-0 flex-1 truncate text-caption text-muted-foreground" data-testid="ask-browser-title">
			{label} · a still picture{picture.cut ? ' (long page: scaled down)' : ''}
		</p>

		<Button class="min-h-8 gap-1.5 px-2 text-body-sm max-lg:min-h-11" data-testid="ask-browser-done" onclick={ondone} size="sm" variant="default">
			<CheckIcon aria-hidden="true" size={16} />Done
		</Button>
	</div>

	<AskPictureView alt={label} class="min-h-0 flex-1 overflow-auto p-2" fill imgTestid="ask-picture-img" initialTool={startOn} rootClass="min-h-0 flex-1" {surface} {url} wholeLabel="Ask about this whole page" {words} />
</div>
