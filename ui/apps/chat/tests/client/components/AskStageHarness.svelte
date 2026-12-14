<script lang="ts">
	// a 400 x 200 picture with the stage over it; what the stage gives back is kept in `log` for the test to read
	import AskStage, { type StageMarker } from '#lib/components/app/ask/AskStage.svelte';
	import type { AskBox } from '#lib/types/index.ts';
	import { AskInk, type InkTool } from '#lib/utils/ask/ink.svelte.ts';

	interface Props {
		mode: InkTool;
		hot?: string | null;
		markers?: StageMarker[];
		log: { areas: AskBox[]; added: number; exits?: number; notes: string[]; opened: string[] };
		/** the marks being made: a test reads them (`ink.marks`) and can set the ink first */
		ink?: AskInk;
		minBoxPx?: number;
		minBoxFraction?: number;
		maxStrokes?: number;
		maxTotalPoints?: number;
	}

	let { hot = null, log, markers = [], maxStrokes, maxTotalPoints, minBoxFraction, minBoxPx, mode, ink = new AskInk() }: Props = $props();
</script>

<div class="relative" data-testid="harness" style="width: 400px; height: 200px; background: #ddd">
	<AskStage
		{hot}
		{ink}
		label="plan.png"
		{markers}
		{maxStrokes}
		{maxTotalPoints}
		{minBoxFraction}
		{minBoxPx}
		{mode}
		onadd={() => log.added++}
		onarea={(box) => log.areas.push(box)}
		onexit={() => (log.exits = (log.exits ?? 0) + 1)}
		onnote={(text) => log.notes.push(text)}
		onopen={(id) => log.opened.push(id)}
	/>
</div>
