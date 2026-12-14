<script lang="ts">
	/**
	 * The layer over a picture where Area and Draw happen (docs/plans/select-and-ask.md 3.6). It knows only "a picture of this shape": it gives back a box or
	 * strokes as fractions 0..1 of the picture, and shows the markers (an outline and a number for an area, the pen strokes for a drawing) of what the person
	 * already asked about. With Select it lets every pointer event through (so the page scrolls and zooms as usual, and a picture that takes clicks still does);
	 * `touch-action: none` and pointer capture exist only while Area or Draw is on.
	 *
	 * Keyboard (Area): Tab to the picture, the arrows move a cross (10 px, Shift 50), Enter starts a box there, the arrows grow it, Enter finishes it, Escape
	 * cancels. Keyboard (Draw): Enter adds the drawing, Cmd or Ctrl+Z takes back the last stroke, Escape throws the drawing away; the pen itself needs a pointer.
	 */
	import { untrack } from 'svelte';
	import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
	import type { AskBox, AskPoint, AskStroke } from '#lib/types/index.ts';
	import { BADGE_PX, badgeSpots } from '#lib/utils/picture/badges.ts';
	import { boxFromPoints, boxTooSmall, moveCrosshair, strokesBox } from '#lib/utils/picture/crop.ts';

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

	let { hot = null, label, markers, maxStrokes = ASK_PICTURE.MAX_STROKES, maxTotalPoints = ASK_PICTURE.MAX_RAW_POINTS, minBoxFraction = 0, minBoxPx = ASK_PICTURE.MIN_BOX_PX, mode, onadd, onarea, onnote, onopen, strokes = $bindable() }: Props = $props();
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
			if (event.key === 'Enter' && strokes.length > 0) {
				event.preventDefault();
				onadd();
			} else if (event.key === 'Escape' && strokes.length > 0) {
				event.preventDefault();
				event.stopPropagation();
				strokes = [];
			} else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && strokes.length > 0) {
				event.preventDefault();
				strokes = strokes.slice(0, -1);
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

	// where each number goes: the top left of what it marks (a drawing: of its strokes), moved clear of the numbers before it
	const spots = $derived(
		badgeSpots(
			markers.map((m) => {
				const at = (m.strokes && strokesBox(m.strokes)) || m.box;

				return { x: at.x * width - BADGE_PX / 4, y: at.y * height - BADGE_PX / 4 };
			}),
			width,
			height
		)
	);
	const points = (s: AskStroke) => s.map((p) => `${p.x},${p.y}`).join(' ');
	const pct = (n: number) => `${n * 100}%`;
	const hint = $derived(
		mode === 'area'
			? `Area tool on ${label}. Arrow keys move the cross, Enter starts a box and Enter again finishes it, Escape cancels.`
			: `Draw tool on ${label}. Draw with a mouse, a finger or a pen. Enter adds the drawing, Escape throws it away, Command Z takes back a stroke.`
	);
</script>

<!-- the stage fills the picture. Its markers never take an event except a click on a number; the layer that takes the pen and the keys exists only while Area or Draw is on, so with Select the picture under it keeps every click, scroll and zoom -->
<div bind:clientHeight={height} bind:clientWidth={width} class="pointer-events-none absolute inset-0" data-mode={mode} data-testid="ask-stage">
	<!-- strokes: one drawing description for the marker and for the live pen (fractions of the picture, so zoom never moves them) -->
	<svg aria-hidden="true" class="absolute inset-0 size-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 1 1">
		{#each markers as m (m.id)}
			{#each m.strokes ?? [] as s, i (i)}
				<polyline fill="none" points={points(s)} stroke="#1c1c1e" stroke-linecap="round" stroke-linejoin="round" stroke-width={hot === m.id ? 7 : 5} vector-effect="non-scaling-stroke" />

				<polyline data-marker-stroke={m.id} fill="none" points={points(s)} stroke="#4f46e5" stroke-linecap="round" stroke-linejoin="round" stroke-width={hot === m.id ? 4 : 3} vector-effect="non-scaling-stroke" />
			{/each}
		{/each}

		{#each live ? [...strokes, live] : strokes as s, i (i)}
			<polyline fill="none" points={points(s)} stroke="#1c1c1e" stroke-linecap="round" stroke-linejoin="round" stroke-width="5" vector-effect="non-scaling-stroke" />

			<polyline data-live-stroke fill="none" points={points(s)} stroke="#4f46e5" stroke-linecap="round" stroke-linejoin="round" stroke-width="3" vector-effect="non-scaling-stroke" />
		{/each}
	</svg>

	<!-- an outline for each area already asked about, and a number for each thing (colour AND a shape: never red, never amber) -->
	{#each markers as m (m.id)}
		{#if !m.strokes}
			<div style:height={pct(m.box.h)} style:left={pct(m.box.x)} style:top={pct(m.box.y)} style:width={pct(m.box.w)} class="pointer-events-none absolute rounded-sm border-primary bg-primary/10 {hot === m.id ? 'border-[3px]' : 'border-2'}" data-marker={m.id} data-marker-n={m.n} data-testid="ask-marker-box"></div>
		{/if}
	{/each}

	{#each markers as m, i (m.id)}
		<button
			style:left="{spots[i]?.x ?? 0}px"
			style:top="{spots[i]?.y ?? 0}px"
			aria-label="Selected {m.n}. Open its comment."
			class="pointer-events-auto absolute flex size-7 items-center justify-center rounded-full border border-background bg-primary text-caption font-semibold text-primary-foreground before:absolute before:-inset-2 before:content-[''] {mode === 'select' ? '' : 'invisible'}"
			data-badge-n={m.n}
			data-badge-of={m.id}
			data-testid="ask-marker"
			onclick={() => onopen(m.id)}
			tabindex={mode === 'select' ? 0 : -1}
			type="button"
		>
			{m.n}
		</button>
	{/each}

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
		<div style:height={pct(rubber.h)} style:left={pct(rubber.x)} style:top={pct(rubber.y)} style:width={pct(rubber.w)} class="pointer-events-none absolute rounded-sm border-2 border-dashed border-primary bg-primary/10" data-testid="ask-rubber"></div>
	{/if}

	{#if mode === 'area' && focused && cross}
		<div style:left="{cross.x}px" aria-hidden="true" class="pointer-events-none absolute top-0 h-full w-px bg-primary" data-testid="ask-cross"></div>

		<div style:top="{cross.y}px" aria-hidden="true" class="pointer-events-none absolute left-0 h-px w-full bg-primary"></div>
	{/if}
		</div>
	{/if}
</div>
