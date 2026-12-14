<script lang="ts">
	// a 400 x 200 picture with the stage over it; what the stage gives back is kept in `log` for the test to read
	import AskStage, { type StageMarker } from '#lib/components/app/ask/AskStage.svelte';
	import type { AskBox, AskStroke } from '#lib/types/index.ts';

	interface Props {
		mode: 'select' | 'area' | 'draw';
		markers?: StageMarker[];
		log: { areas: AskBox[]; added: number; notes: string[]; opened: string[] };
		strokes?: AskStroke[];
	}

	let { log, markers = [], mode, strokes = $bindable([]) }: Props = $props();
</script>

<div class="relative" data-testid="harness" style="width: 400px; height: 200px; background: #ddd">
	<AskStage
		bind:strokes
		label="plan.png"
		{markers}
		{mode}
		onadd={() => log.added++}
		onarea={(box) => log.areas.push(box)}
		onnote={(text) => log.notes.push(text)}
		onopen={(id) => log.opened.push(id)}
	/>
</div>
