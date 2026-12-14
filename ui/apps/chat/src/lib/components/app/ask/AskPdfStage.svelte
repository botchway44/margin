<script lang="ts">
	/**
	 * Area and Draw over one PDF page (docs/plans/select-and-ask.md 3.6). It knows only "a page of this size on screen" and gives back a box, or pen strokes,
	 * as fractions of the page: zoom and resize never move them. Area: drag a box (or, from the keyboard, Enter starts at the crosshair, the arrow keys grow
	 * it by 10 px, Shift by 50, Enter ends). Draw: pen strokes (Pointer Events: mouse, trackpad, finger, pen), shown here until Add drawing; Cmd+Z removes the
	 * last stroke. `touch-action: none` only while a tool is on, so Select scrolls and zooms the page normally. Nothing here reads the page's text.
	 */
	import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
	import type { AskBox } from '#lib/types/index.ts';
	import { boxFromDrag, type Pt } from '#lib/utils/ask/pdf.ts';

	interface Props {
		tool: 'area' | 'draw';
		/** the page's size on screen, in px */
		width: number;
		height: number;
		strokes: Pt[][];
		onarea: (box: AskBox) => void;
		/** Enter in Draw: add what is drawn */
		onadd: () => void;
	}

	let { height, onadd, onarea, strokes = $bindable(), tool, width }: Props = $props();

	let stage = $state<HTMLDivElement>();
	let from = $state<Pt | null>(null);
	let to = $state<Pt | null>(null);
	let drawing = false;
	// the keyboard's crosshair: where it is, and where the box started (null until the first Enter)
	let cross = $state<Pt | null>(null);
	let kbFrom = $state<Pt | null>(null);
	let points = 0;

	const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
	const rubber = $derived(from && to ? boxFromDrag(from, to) : null);
	const kb = $derived(kbFrom && cross ? boxFromDrag(kbFrom, cross) : null);
	const shown = $derived(rubber ?? kb);

	function at(e: PointerEvent): Pt {
		const r = stage?.getBoundingClientRect();

		return r && r.width > 0 && r.height > 0 ? { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) } : { x: 0, y: 0 };
	}

	function down(e: PointerEvent) {
		if (e.button !== 0 && e.pointerType === 'mouse') return;

		stage?.setPointerCapture(e.pointerId);
		const p = at(e);

		if (tool === 'area') {
			from = p;
			to = p;

			return;
		}

		drawing = true;
		strokes = [...strokes, [p]];
		points++;
	}

	function move(e: PointerEvent) {
		if (tool === 'area' && from) {
			to = at(e);

			return;
		}

		if (!drawing || points >= ASK_PDF.MAX_STROKE_POINTS) return;

		const p = at(e);
		const last = strokes[strokes.length - 1];
		const prev = last[last.length - 1];

		// a point only when the pen moved 2 px: a long drag stays a short list
		if (Math.hypot((p.x - prev.x) * width, (p.y - prev.y) * height) < 2) return;

		last.push(p);
		strokes = strokes;
		points++;
	}

	function up() {
		if (tool === 'area' && from && to) {
			const box = boxFromDrag(from, to);

			from = null;
			to = null;

			if (box) onarea(box);

			return;
		}

		drawing = false;
	}

	function onkeydown(e: KeyboardEvent) {
		if (tool === 'draw') {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && strokes.length > 0) {
				e.preventDefault();
				points = Math.max(0, points - (strokes[strokes.length - 1]?.length ?? 0));
				strokes = strokes.slice(0, -1);
			} else if (e.key === 'Enter' && strokes.length > 0) {
				e.preventDefault();
				onadd();
			}

			return;
		}

		const step = (e.shiftKey ? 50 : 10) / Math.max(1, e.key === 'ArrowUp' || e.key === 'ArrowDown' ? height : width);

		if (e.key === 'Enter') {
			e.preventDefault();

			if (!kbFrom) {
				cross ??= { x: 0.5, y: 0.5 };
				kbFrom = cross;
			} else {
				const box = kb;

				kbFrom = null;

				if (box) onarea(box);
			}

			return;
		}

		if (e.key === 'Escape' && kbFrom) {
			kbFrom = null;

			return;
		}

		const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
		const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;

		if (dx === 0 && dy === 0) return;

		e.preventDefault();
		const now = cross ?? { x: 0.5, y: 0.5 };

		cross = { x: clamp01(now.x + dx), y: clamp01(now.y + dy) };
	}

	const path = (s: Pt[]) => s.map((p) => `${(p.x * 100).toFixed(3)},${(p.y * 100).toFixed(3)}`).join(' ');
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	bind:this={stage}
	aria-label={tool === 'area' ? 'Page area tool. Drag a box on the page, or press Enter to start a box with the keyboard, move with the arrow keys and press Enter again.' : 'Draw tool. Draw on the page with a pen or the mouse, then press Enter to add the drawing.'}
	class="absolute inset-0 z-10 cursor-crosshair outline-none focus-visible:ring-2 focus-visible:ring-ring"
	data-testid="ask-pdf-stage"
	data-tool={tool}
	onblur={() => (kbFrom = null)}
	{onkeydown}
	onpointercancel={up}
	onpointerdown={down}
	onpointermove={move}
	onpointerup={up}
	role="application"
	style="touch-action: none;"
	tabindex="0"
>
	<svg aria-hidden="true" class="pointer-events-none absolute inset-0 size-full" preserveAspectRatio="none" viewBox="0 0 100 100">
		{#each strokes as stroke, i (i)}
			<polyline fill="none" points={path(stroke.length === 1 ? [...stroke, { x: stroke[0].x + 0.0005, y: stroke[0].y }] : stroke)} stroke="var(--color-primary)" stroke-linecap="round" stroke-linejoin="round" stroke-width="3" vector-effect="non-scaling-stroke" />
		{/each}
	</svg>

	{#if shown}
		<div class="pointer-events-none absolute rounded-sm border-2 border-primary bg-primary/10" data-testid="ask-pdf-rubber" style="left:{shown.x * 100}%;top:{shown.y * 100}%;width:{shown.w * 100}%;height:{shown.h * 100}%"></div>
	{/if}

	{#if tool === 'area' && cross && !from}
		<div class="pointer-events-none absolute h-px w-6 -translate-x-1/2 bg-primary" style="left:{cross.x * 100}%;top:{cross.y * 100}%"></div>

		<div class="pointer-events-none absolute h-6 w-px -translate-y-1/2 bg-primary" style="left:{cross.x * 100}%;top:{cross.y * 100}%"></div>
	{/if}
</div>
