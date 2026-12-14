<script lang="ts">
	// the side panel in small: a text part with the pill, the comment popover, and the marks of the cards already added (their bubbles reopen the popover)
	import AskFloatInput from '#lib/components/app/ask/AskFloatInput.svelte';
	import AskWordMarks from '#lib/components/app/ask/AskWordMarks.svelte';
	import SelectionBar from '#lib/components/app/selection/SelectionBar.svelte';
	import { currentAskKey } from '#lib/services/ask.service.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';

	const text = '# Budget\n\nFirst paragraph here.\nSecond paragraph here.\n';
	let frame = $state<HTMLElement>();
	let part = $state<HTMLElement>();
	const items = $derived(askStore.items(currentAskKey()).map((item, i) => ({ item, n: i + 1 })));

	function rangeFor(item: { at: { start?: number; end?: number } }): Range | null {
		const node = part?.firstChild;

		if (!node) return null;

		const range = document.createRange();

		range.setStart(node, item.at.start ?? 0);
		range.setEnd(node, item.at.end ?? 0);

		return range;
	}
</script>

<div data-testid="side-panel" style="position:relative;width:520px;height:360px;overflow:auto;margin:20px">
	<div bind:this={frame} class="relative" style="padding:10px 44px 10px 10px">
		<pre bind:this={part} data-ask-from="file" data-ask-part="notes.md" data-ask-title="notes.md" data-ask-where="notes.md" style="margin:0;font:14px/20px monospace;white-space:pre-wrap">{text}</pre>

		<AskWordMarks {frame} {items} {rangeFor} />
	</div>
</div>

<SelectionBar mode="ask" />
<AskFloatInput />
