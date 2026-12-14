<script lang="ts">
	/**
	 * The layer over a picture where Area and Draw happen (docs/plans/select-and-ask.md 3.6). It knows only "a picture of this shape": it gives back a box or
	 * strokes as fractions 0..1 of the picture, and shows the markers (an outline and a number for an area, the pen strokes for a drawing) of what the person
	 * already asked about. With Select it lets every pointer event through (so the page scrolls and zooms as usual, and a picture that takes clicks still does);
	 * `touch-action: none` and pointer capture exist only while Area or Draw is on.
	 *
	 * Keyboard (Area): Tab to the picture, the arrows move a cross (10 px, Shift 50), Enter starts a box there, the arrows grow it, Enter finishes it, Escape
	 * cancels. Keyboard (Draw): the same cross; Space puts a point of a stroke down, Enter ends the stroke (with none being made, Enter adds the drawing), Cmd or Ctrl+Z takes back the last stroke, Escape drops the stroke being made and then the drawing.
	 */
	import AskMarks, { type AskMark } from '#lib/components/app/ask/AskMarks.svelte';
	import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
	import type { AskBox, AskPoint, AskStroke } from '#lib/types/index.ts';
		import { boxFromPoints, boxTooSmall, moveCrosshair } from '#lib/utils/picture/crop.ts';
	import { untrack } from 'svelte';

	export interface StageMarker {
		id: string;
		/** its number: its place in the list */
		n: number;
		box: AskBox;
		strokes?: AskStroke[];
	}

	interface Props {
		mode: 'select' | 'area' | 'draw';
		markers: StageMarker[];
		/** marks of words on the same page, drawn in the same layer so no two bubbles overlap */
		words?: AskMark[];
		/** the marker of the card the pointer is on */
		hot?: string | null;
		/** the strokes drawn and not yet added */
		strokes: AskStroke[];
		/** the picture's name, for a screen reader */
		label: string;
		onarea: (box: AskBox) => void;
		/** Enter in Draw: add the strokes as a drawing */
		onadd: () => void;
		onopen: (id: string) => void;
		/** a line for the person: a box too small, the most strokes */
		onnote: (text: string) => void;
		/** the smallest box side in pixels as shown (default 8) */
		minBoxPx?: number;
		/** the smallest box side as a fraction of the picture (default 0; a PDF page uses 0.01) */
		minBoxFraction?: number;
		/** the most strokes in one drawing (default 30) */
		maxStrokes?: number;
		/** the most points kept across the strokes being drawn (default 20,000) */
		maxTotalPoints?: number;
	}

	let { hot = null, label, markers, maxStrokes = ASK_PICTURE.MAX_STROKES, maxTotalPoints = ASK_PICTURE.MAX_RAW_POINTS, minBoxFraction = 0, minBoxPx = ASK_PICTURE.MIN_BOX_PX, mode, onadd, onarea, onnote, onopen, strokes = $bindable(), words = [] }: Props = $props();
	/** the one pointer being followed: a second finger is ignored until it lets go */
	let activePointer: number | null = null;
	const tooSmall = (box: AskBox) => boxTooSmall(box, width, height, { minFraction: minBoxFraction, minPx: minBoxPx });
	const totalPoints = () => strokes.reduce((n, s) => n + s.length, 0) + (live?.length ?? 0);
	let root = $state<HTMLElement>();
	let width = $state(0);
	let height = $state(0);
	let focused = $state(false);
	/** a drag: its two corners in pixels of what is shown */
	let drag = $state<{ a: AskPoint; b: AskPoint; moved: boolean } | null>(null);
	/** the stroke being drawn, in fractions */
	let live = $state<AskStroke | null>(null);
	/** the keyboard cross, and where a keyboard box started */
	let cross = $state<AskPoint | null>(null);
	let kbStart = $state<AskPoint | null>(null);

	const toFraction = (p: AskPoint): AskPoint => ({ x: Math.min(1, Math.max(0, p.x / (width || 1))), y: Math.min(1, Math.max(0, p.y / (height || 1))) });

	function at(event: PointerEvent): AskPoint {
		const rect = (root as HTMLElement).getBoundingClientRect();

		return { x: Math.min(rect.width, Math.max(0, event.clientX - rect.left)), y: Math.min(rect.height, Math.max(0, event.clientY - rect.top)) };
	}

	const rubber = $derived.by(() => {
		if (drag) return boxFromPoints(drag.a, drag.b, width, height);

		return kbStart && cross ? boxFromPoints(kbStart, cross, width, height) : null;
	});

	function down(event: PointerEvent) {
		if (mode === 'select' || event.button !== 0 || activePointer !== null) return;

		try {
			root?.setPointerCapture(event.pointerId);
		} catch {
			// a pointer that already ended cannot be captured: the events still reach the layer
		}

		activePointer = event.pointerId;
		const p = at(event);

		if (mode === 'area') {
			drag = { a: p, b: p, moved: false };

			return;
		}

		if (strokes.length >= maxStrokes) {
			activePointer = null;
			onnote(`That is the most strokes for one drawing (${maxStrokes}). Add the drawing first.`);

			return;
		}

		live = [toFraction(p)];
	}

	function move(event: PointerEvent) {
		if (event.pointerId !== activePointer) return;

		if (drag) {
			const b = at(event);

			drag = { ...drag, b, moved: drag.moved || Math.abs(b.x - drag.a.x) + Math.abs(b.y - drag.a.y) > 3 };
		} else if (live) {
			const next = toFraction(at(event));
			const last = live[live.length - 1];

			// a point closer than about a pixel adds nothing
			if (totalPoints() < maxTotalPoints && Math.abs(next.x - last.x) * width + Math.abs(next.y - last.y) * height >= 1.5) live = [...live, next];
		}
	}

	function up(event: PointerEvent) {
		if (event.pointerId !== activePointer) return;

		activePointer = null;

		if (drag) {
			// the last position counts even when no move came with it (a quick flick)
			const b = at(event);
			const box = boxFromPoints(drag.a, b, width, height);
			const moved = drag.moved || Math.abs(b.x - drag.a.x) + Math.abs(b.y - drag.a.y) > 3;

			drag = null;

			if (tooSmall(box)) {
				if (moved) onnote('Drag a bigger box.');
			} else onarea(box);

			return;
		}

		if (live) {
			const last = toFraction(at(event));

			if (totalPoints() < maxTotalPoints && (live.length > 1 || last.x !== live[0].x || last.y !== live[0].y)) live = [...live, last];

			// one tap is a dot: two equal points draw it with the round caps
			strokes = [...strokes, live.length === 1 ? [live[0], live[0]] : live];
			live = null;
		}
	}

	function cancel(event?: PointerEvent) {
		// a second finger's cancel is not the first finger's
		if (event && event.pointerId !== activePointer) return;

		activePointer = null;
		drag = null;
		live = null;
		kbStart = null;
	}

	function keydown(event: KeyboardEvent) {
		if (mode === 'draw') {
			cross ??= { x: width / 2, y: height / 2 };

			if (event.key === ' ' && !event.metaKey && !event.ctrlKey) {
				// a point of the stroke being made with the keys (the same cross as Area): the pen without a pointer
				event.preventDefault();

				if (!live && strokes.length >= maxStrokes) onnote(`That is the most strokes for one drawing (${maxStrokes}). Add the drawing first.`);
				else if (totalPoints() < maxTotalPoints) live = [...(live ?? []), toFraction(cross)];

				return;
			}

			if (event.key === 'Enter' && live) {
				// Enter ends the stroke being made; the next Enter (with none being made) adds the drawing
				event.preventDefault();
				strokes = [...strokes, live.length === 1 ? [live[0], live[0]] : live];
				live = null;
			} else if (event.key === 'Enter' && strokes.length > 0) {
				event.preventDefault();
				onadd();
			} else if (event.key === 'Escape' && (live || strokes.length > 0)) {
				event.preventDefault();
				event.stopPropagation();

				// the stroke being made first, then the drawing
				if (live) live = null;
				else strokes = [];
			} else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && strokes.length > 0) {
				event.preventDefault();
				strokes = strokes.slice(0, -1);
			} else {
				const moved = moveCrosshair(cross, event.key, event.shiftKey, width, height);

				if (moved) {
					event.preventDefault();
					cross = moved;
				}
			}

			return;
		}

		if (mode !== 'area') return;

		cross ??= { x: width / 2, y: height / 2 };

		if (event.key === 'Enter') {
			event.preventDefault();

			if (!kbStart) {
				kbStart = cross;

				return;
			}

			const box = boxFromPoints(kbStart, cross, width, height);

			kbStart = null;

			if (tooSmall(box)) onnote('Move the cross further to make a bigger box.');
			else onarea(box);

			return;
		}

		if (event.key === 'Escape' && (kbStart || drag)) {
			event.preventDefault();
			event.stopPropagation();
			cancel();

			return;
		}

		const moved = moveCrosshair(cross, event.key, event.shiftKey, width, height);

		if (moved) {
			event.preventDefault();
			cross = moved;
		}
	}

	// leaving the tool drops half-made things
	$effect(() => {
		// a tool change in the middle of a drag lets go of the pointer, or the stage would wait for it forever
		void mode;
		untrack(() => (activePointer = null));

		if (mode !== 'area') {
			drag = null;
			kbStart = null;
			cross = null;
		}

		if (mode !== 'draw') live = null;
	});

	// every selected thing on the picture, in the one look (AskMarks): an area or page is a dashed box, a drawing its strokes and the box that is sent
	const marks = $derived<AskMark[]>([...words, ...markers.map((m) => ({ box: m.box, hot: hot === m.id, id: m.id, n: m.n, strokes: m.strokes }))]);
	const points = (s: AskStroke) => s.map((p) => `${p.x},${p.y}`).join(' ');
	const pct = (n: number) => `${n * 100}%`;
	const hint = $derived(
		mode === 'area'
			? `Area tool on ${label}. Arrow keys move the cross, Enter starts a box and Enter again finishes it, Escape cancels.`
			: `Draw tool on ${label}. Draw with a mouse, a finger or a pen, or with the keys: arrow keys move the cross, Space puts a point down, Enter ends the stroke, Enter again adds the drawing. Escape drops the stroke or the drawing, Command Z takes back a stroke.`
	);
</script>

<!-- the stage fills the picture. Its markers never take an event except a click on a number; the layer that takes the pen and the keys exists only while Area or Draw is on, so with Select the picture under it keeps every click, scroll and zoom -->
<div bind:clientHeight={height} bind:clientWidth={width} class="pointer-events-none absolute inset-0" data-mode={mode} data-testid="ask-stage">
	<AskMarks {marks} onopen={onopen} quiet={mode !== 'select'} />

	<!-- the pen's live strokes (fractions of the picture, so zoom never moves them); the marks of earlier things are drawn by AskMarks -->
	<svg aria-hidden="true" class="absolute inset-0 size-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 1 1">
		{#each live ? [...strokes, live] : strokes as s, i (i)}
			<polyline data-live-stroke fill="none" points={points(s)} stroke="var(--ask-mark)" stroke-linecap="round" stroke-linejoin="round" stroke-width="3" vector-effect="non-scaling-stroke" />
		{/each}
	</svg>

	{#if mode !== 'select'}
		<!-- an application region on purpose: it takes the pen and the arrow keys (Area and Draw), which the page's own keys must not -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			bind:this={root}
			style:touch-action="none"
			aria-label={hint}
			class="pointer-events-auto absolute inset-0 cursor-crosshair select-none outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
			data-testid="ask-layer"
			onblur={() => (focused = false)}
			onfocus={() => (focused = true)}
			onkeydown={keydown}
			onlostpointercapture={cancel}
			onpointercancel={cancel}
			onpointerdown={down}
			onpointermove={move}
			onpointerup={up}
			role="application"
			tabindex="0"
		>
	{#if rubber}
		<div style:height={pct(rubber.h)} style:left={pct(rubber.x)} style:top={pct(rubber.y)} style:width={pct(rubber.w)} class="pointer-events-none absolute rounded-sm border-[1.5px] border-dashed border-ask-mark bg-ask-mark-fill" data-testid="ask-rubber"></div>
	{/if}

	{#if (mode === 'area' || mode === 'draw') && focused && cross}
		<div style:left="{cross.x}px" aria-hidden="true" class="pointer-events-none absolute top-0 h-full w-px bg-primary" data-testid="ask-cross"></div>

		<div style:top="{cross.y}px" aria-hidden="true" class="pointer-events-none absolute left-0 h-px w-full bg-primary"></div>
	{/if}
		</div>
	{/if}
</div>
