<script lang="ts">
	/**
	 * The live browser's ask toolbar (#770's pill, as it is): one slim dark strip at the BOTTOM of the page area, inside the chat page (so it never sits under the native page; the
	 * page area shrinks by its height). It is self-contained and takes where it sits from ONE prop, `placement`, so the native overlay (docs/plans/browser-top-bar.md, slice 2) can
	 * move it without touching the tools. Today the only placement is `bottom`; nothing here is draggable yet.
	 */
	import AskPill from '#lib/components/app/ask/AskPill.svelte';
	import type { AskInk, InkTool } from '#lib/utils/ask/ink.svelte.ts';

	export type AskToolbarPlacement = 'bottom';

	interface Props {
		ink: AskInk;
		placement?: AskToolbarPlacement;
		ready: boolean;
		/** pick mode is on the live page, and what the comment strip is doing (the state specs and tests read) */
		picking: boolean;
		pickMode: 'idle' | 'pending' | 'editing';
		/** a picked block is waiting for its comment (the bin drops it) */
		pending: boolean;
		el?: HTMLElement | null;
		ontool: (tool: InkTool) => void;
		onadd: () => void;
		onwhole: () => void;
		ondrop: () => void;
		onclose: () => void;
	}

	let { el = $bindable(null), ink, onadd, onclose, ondrop, ontool, onwhole, pending, picking, pickMode, placement = 'bottom', ready }: Props = $props();

	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;

		event.preventDefault();
		onclose();
	}
</script>

<div bind:this={el} data-pick-mode={pickMode} data-picking={picking} data-placement={placement} data-testid="ask-live-strip" onkeydown={keydown} role="presentation">
	<AskPill donetestid="ask-live-close" float="strip" {ink} onadd={onadd} ondone={onclose} ondrop={ondrop} ontool={ontool} onwhole={onwhole} {pending} {ready} selectHint="Click a block to pick it. Shift-click adds more. Esc stops." wholeLabel="Ask about this whole page" />
</div>
