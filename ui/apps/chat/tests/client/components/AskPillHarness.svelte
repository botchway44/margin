<script lang="ts">
	// a 400 x 200 picture with the stage and the Ask pill over it, in a frame of `room` pixels; what the pill asks for is kept in `log` for the test to read
	import AskPill from '#lib/components/app/ask/AskPill.svelte';
	import AskStage from '#lib/components/app/ask/AskStage.svelte';
	import { AskInk, type InkTool } from '#lib/utils/ask/ink.svelte.ts';

	interface Props {
		log: { added: number; addedMarks: number; whole: number; notes: string[]; tools: InkTool[] };
		ink?: AskInk;
		room?: number;
		draw?: boolean;
		withWhole?: boolean;
		/** the add takes a moment, as a cut does */
		slow?: boolean;
	}

	let { draw = true, ink = new AskInk(), log, room = 700, slow = false, withWhole = true }: Props = $props();
</script>

<div class="relative" data-testid="room" style="width: {room}px; height: 330px; background: #eee">
	<div class="relative" data-testid="harness" style="width: 400px; height: 200px; background: #ddd">
		<AskStage {ink} label="plan.png" markers={[]} mode={ink.tool} onadd={() => log.added++} onarea={() => {}} onexit={() => (ink.tool = 'select')} onnote={(text) => log.notes.push(text)} onopen={() => {}} />
	</div>

	<AskPill
		{draw}
		float="fixed"
		{ink}
		onadd={() =>
			void ink.guard(async () => {
				if (slow) await new Promise((done) => setTimeout(done, 80));

				log.added++;
				log.addedMarks = ink.marks.length;
			})}
		ontool={(next) => {
			ink.tool = next;
			log.tools.push(next);
		}}
		onwhole={withWhole ? () => log.whole++ : undefined}
		ready
		wholeLabel="Ask about this picture"
	/>
</div>
