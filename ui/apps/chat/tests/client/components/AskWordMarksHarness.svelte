<script lang="ts">
	// a three-line <pre> (the part) inside a relative frame, with the words marks beside it; the first two lines and the last word are "selected"
	import AskWordMarks from '#lib/components/app/ask/AskWordMarks.svelte';
	import type { AskItem } from '#lib/types/index.ts';

	let { from = 0, to = 7 }: { from?: number; to?: number } = $props();
	let frame = $state<HTMLElement>();
	let part = $state<HTMLElement>();
	const item = (id: string): AskItem => ({ at: { end: to, start: from }, comment: '', id, kind: 'words', quote: 'x', source: { from: 'file', label: 'f', title: 't', where: 'w' } });

	function rangeFor(): Range | null {
		const node = part?.firstChild;

		if (!node) return null;

		const range = document.createRange();

		range.setStart(node, from);
		range.setEnd(node, to);

		return range;
	}
</script>

<div bind:this={frame} class="relative" data-testid="frame" style="width: 300px; padding: 10px 40px 10px 10px">
	<pre bind:this={part} data-ask-part="w" style="margin:0;font:14px/20px monospace;white-space:pre-wrap">aaaa
bbbb
cccc
</pre>

	<AskWordMarks {frame} items={[{ item: item('one'), n: 1 }]} {rangeFor} />
</div>
