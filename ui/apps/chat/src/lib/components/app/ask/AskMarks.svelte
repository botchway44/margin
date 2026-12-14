<script lang="ts">
	/**
	 * How every selected thing looks, on every surface (docs/plans/ask-look.md 3.1): a dashed blue outline with a pale blue fill, one box per line for words
	 * (`rects`, pixels in the frame) or one box for an area, a whole page or a picture (`box`, fractions of the frame); strokes stay solid with a dashed outline
	 * round the box that is cut and sent (no fill). A hot mark (its card or bubble has the pointer) is outlined solid with a deeper fill. Each numbered mark has
	 * its AskBubble at the right edge of the frame. Put it inside a `relative` frame that is NOT the selectable part (the bubbles' numbers must never be part
	 * of the text). It takes no pointer event except a click on a bubble, and nothing moves: marks and bubbles appear without motion.
	 */
	import AskBubble from '#lib/components/app/ask/AskBubble.svelte';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import type { AskBox, AskStroke } from '#lib/types/index.ts';
	import { bubbleTops, type Rect } from '#lib/utils/ask/line-rects.ts';

	export interface AskMark {
		id: string;
		/** its place in the whole list */
		n: number;
		hot: boolean;
		/** words: one box per visual line, pixels from the frame's top left */
		rects?: Rect[];
		/** an area, a whole page, a picture or the cut of a drawing: fractions of the frame */
		box?: AskBox;
		strokes?: AskStroke[];
	}

	interface Props {
		marks: AskMark[];
		/** a tool is on: bubbles stay put and cannot be reached */
		quiet?: boolean;
		onopen?: (id: string) => void;
		/** the frame's height when it is not the marks' own box (a frame that scrolls inside a taller one) */
	}

	let { marks, onopen = (id: string) => (askStore.opened = id), quiet = false }: Props = $props();
	let width = $state(0);
	let height = $state(0);
	const BUBBLE = 28;
	const kind = (m: AskMark) => (m.strokes ? 'drawing' : m.rects ? 'words' : 'area');
	const boxes = (m: AskMark): Rect[] => m.rects ?? (m.box ? [{ h: m.box.h * height, w: m.box.w * width, x: m.box.x * width, y: m.box.y * height }] : []);
	// the bubble's wish: level with the top of the mark (a drawing: of its strokes)
	const wanted = $derived(marks.map((m) => boxes(m)[0]?.y ?? 0));
	const tops = $derived(bubbleTops(wanted, BUBBLE, 2, height));
	const points = (s: AskStroke) => s.map((p) => `${p.x},${p.y}`).join(' ');
	const pct = (n: number) => `${n * 100}%`;
</script>

<div bind:clientHeight={height} bind:clientWidth={width} class="pointer-events-none absolute inset-0 z-[5]" data-testid="ask-marks">
	{#each marks as m (m.id)}
		{#if m.strokes}
			<svg aria-hidden="true" class="absolute inset-0 size-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 1 1">
				{#each m.strokes as s, i (i)}
					<polyline data-mark-stroke={m.id} fill="none" points={points(s)} stroke="var(--ask-mark)" stroke-linecap="round" stroke-linejoin="round" stroke-width={m.hot ? 4 : 3} vector-effect="non-scaling-stroke" />
				{/each}
			</svg>
		{/if}

		{#if m.box && !m.rects}
			<div
				style:height={pct(m.box.h)}
				style:left={pct(m.box.x)}
				style:top={pct(m.box.y)}
				style:width={pct(m.box.w)}
				class="absolute rounded-sm border-ask-mark {m.hot ? 'border-2 border-solid' : 'border-[1.5px] border-dashed'} {m.strokes ? '' : m.hot ? 'bg-ask-mark-hot-fill' : 'bg-ask-mark-fill'}"
				data-hot={m.hot ? '' : undefined}
				data-kind={kind(m)}
				data-mark={m.id}
				data-n={m.n}
				data-testid="ask-mark"
			></div>
		{:else}
			{#each m.rects ?? [] as r, i (i)}
				<div
					style:height="{r.h}px"
					style:left="{r.x}px"
					style:top="{r.y}px"
					style:width="{r.w}px"
					class="absolute rounded-sm border-ask-mark {m.hot ? 'border-2 border-solid bg-ask-mark-hot-fill' : 'border-[1.5px] border-dashed bg-ask-mark-fill'}"
					data-hot={m.hot ? '' : undefined}
					data-kind="words"
					data-mark={m.id}
					data-n={m.n}
					data-testid="ask-mark"
				></div>
			{/each}
		{/if}
	{/each}

	{#each marks as m, i (m.id)}
		{#if boxes(m).length > 0}
			<AskBubble id={m.id} n={m.n} of={marks.length} {onopen} {quiet} top={tops[i] ?? 0} />
		{/if}
	{/each}
</div>
