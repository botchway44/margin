<script lang="ts">
	/**
	 * The live browser's ask toolbar (#770's pill, as it is): one slim strip at the BOTTOM of the page area, inside the chat page (so it never sits under the native page; the
	 * page area shrinks by its height, ONCE, when it opens). Above the pill is the pick row (`AskPickBar`) with one fixed height: the line that says how to pick (or what the
	 * button under the pointer does: a tip floating above would lie over the native page), or the comment field of a pick. It is self-contained and takes where it sits from ONE
	 * prop, `placement`, so the native overlay (docs/plans/browser-top-bar.md, slice 2) can move it without touching the tools. Today the only placement is `bottom`; nothing here is
	 * draggable yet.
	 */
	import AskPickBar from '#lib/components/app/ask/AskPickBar.svelte';
	import AskPill from '#lib/components/app/ask/AskPill.svelte';
	import { currentAskKey } from '#lib/services/ask.service.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import type { AskInk, InkTool } from '#lib/utils/ask/ink.svelte.ts';
	import type { LivePick } from '#lib/utils/ask/live-pick.svelte.ts';

	export type AskToolbarPlacement = 'bottom';

	interface Props {
		ink: AskInk;
		pick: LivePick;
		placement?: AskToolbarPlacement;
		ready: boolean;
		el?: HTMLElement | null;
		ontool: (tool: InkTool) => void;
		onadd: () => void;
		onwhole: () => void;
		onclose: () => void;
	}

	const HINT = 'Click a block on the page to pick it. Shift-click adds more. Esc stops.';

	let { el = $bindable(null), ink, onadd, onclose, ontool, onwhole, pick, placement = 'bottom', ready }: Props = $props();
	/** the tip of the button under the pointer or focus, shown in the pick row while nothing is picked */
	let tip = $state<string | null>(null);

	const mode = $derived(pick.pending ? 'pending' : pick.commenting ? 'editing' : 'idle');
	const label = $derived(pick.pending?.label ?? `Card ${askStore.items(currentAskKey()).findIndex((i) => i.id === pick.commenting) + 1}`);

	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;

		event.preventDefault();
		onclose();
	}
</script>

<div bind:this={el} class="border-t border-border" data-pick-mode={mode} data-picking={pick.picking} data-placement={placement} data-testid="ask-live-strip" onkeydown={keydown} role="presentation">
	<AskPickBar hint={tip ?? HINT} {label} {mode} oncancel={() => pick.cancel()} oninput={(value) => pick.type(value)} onsubmit={() => pick.submit()} preview={pick.pending?.preview ?? ''} value={pick.typed} />

	<AskPill donetestid="ask-live-close" float="strip" {ink} {onadd} ondone={onclose} ondrop={() => pick.cancel()} ontip={(text) => (tip = text)} {ontool} {onwhole} pending={pick.pending !== null} {ready} selectHint="Click a block to pick it. Shift-click adds more. Esc stops." wholeLabel="Ask about this whole page" />
</div>
