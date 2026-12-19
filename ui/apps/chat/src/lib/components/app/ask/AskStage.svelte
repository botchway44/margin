<script lang="ts">
	/**
	 * The layer over a picture where Area and the pill's drawing tools happen (docs/plans/select-and-ask.md 3.6, docs/plans/ask-pill.md). It knows only "a picture of this
	 * shape": it gives back a box as fractions 0..1 of the picture, keeps the marks being made in the `ink` (Pen strokes, Line, Arrow, Rectangle, Ellipse, Step, Text) and shows the
	 * markers (an outline and a number for an area, the strokes for a drawing) of what the person already asked about. With Select it lets every pointer event through (so the
	 * page scrolls and zooms as usual, and a picture that takes clicks still does), except on a mark of its own: that one can be picked, moved, and resized with its eight handles.
	 * `touch-action: none` and pointer capture exist only while a tool is on.
	 *
	 * Keyboard (Area, Line, Arrow, Rectangle, Ellipse): Tab to the picture, the arrows move a cross (10 px, Shift 50), Enter starts at the cross, the arrows grow it, Enter finishes,
	 * Escape cancels. Step and Text: Enter puts it at the cross. Pen: the same cross; Space puts a point of a stroke down, Enter ends the stroke (with none being made, Enter adds the
	 * marks to the chat), Escape drops the stroke being made and then leaves the tool. Cmd or Ctrl+Z takes back the last mark, Delete takes the picked one away.
	 */
	import AskMarkShape from '#lib/components/app/ask/AskMarkShape.svelte';
	import AskMarks, { type AskMark } from '#lib/components/app/ask/AskMarks.svelte';
	import { ASK_INK, ASK_PICTURE } from '#lib/constants/ask.constants.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import type { AskBox, AskPoint, AskStroke } from '#lib/types/index.ts';
	import { type Bounds, type Mark, markBounds, nextStep, resizeMark, shiftMark } from '#lib/utils/ask/marks.ts';
	import { type AskInk, type InkTool, isShapeTool, type ShapeTool } from '#lib/utils/ask/ink.svelte.ts';
	import { boxFromPoints, boxTooSmall, moveCrosshair } from '#lib/utils/picture/crop.ts';
	import { textWidth } from '#lib/utils/ask/ink-outline.ts';
	import { primitives } from '#lib/utils/picture/geometry.ts';
	import { tick, untrack } from 'svelte';

	export interface StageMarker {
		id: string;
		/** its number: its place in the list */
		n: number;
		box: AskBox;
		strokes?: AskStroke[];
	}

	interface Props {
		mode: InkTool;
		/** the marks being made (pen strokes, shapes, steps, labels): shown, picked, moved and resized here */
		ink: AskInk;
		markers: StageMarker[];
		/** marks of words on the same page, drawn in the same layer so no two bubbles overlap */
		words?: AskMark[];
		/** the marker of the card the pointer is on */
		hot?: string | null;
		/** the picture's name, for a screen reader */
		label: string;
		onarea: (box: AskBox) => void;
		/** Enter in Pen with no stroke being made: add the marks to the chat */
		onadd: () => void;
		/** Escape with nothing in progress: leave the tool (the pill goes back to Select) */
		onexit?: () => void;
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

	let { hot = null, ink, label, markers, maxStrokes = ASK_PICTURE.MAX_STROKES, maxTotalPoints = ASK_PICTURE.MAX_RAW_POINTS, minBoxFraction = 0, minBoxPx = ASK_PICTURE.MIN_BOX_PX, mode, onadd, onarea, onexit, onnote, onopen, words = [] }: Props = $props();
	/** the one pointer being followed: a second finger is ignored until it lets go */
	let activePointer: number | null = null;
	const tooSmall = (box: AskBox) => boxTooSmall(box, width, height, { minFraction: minBoxFraction, minPx: minBoxPx });
	const pens = $derived(ink.marks.flatMap((m) => (m.kind === 'pen' ? [m] : [])));
	const shapes = $derived(ink.marks.filter((m) => m.kind !== 'pen'));
	const totalPoints = () => pens.reduce((n, m) => n + m.points.length, 0) + (live?.length ?? 0);
	let root = $state<HTMLElement>();
	let width = $state(0);
	let height = $state(0);
	let focused = $state(false);
	/** a drag: its two corners in pixels of what is shown (an Area, or a shape being drawn) */
	let drag = $state<{ a: AskPoint; b: AskPoint; moved: boolean } | null>(null);
	/** the pen stroke being drawn, in fractions */
	let live = $state<AskStroke | null>(null);
	/** the keyboard cross, and where a keyboard box started */
	let cross = $state<AskPoint | null>(null);
	let kbStart = $state<AskPoint | null>(null);
	/** the Text field, open at a place (fractions of the picture) */
	let typing = $state<{ at: AskPoint; value: string } | null>(null);
	/** where the Text tool was pressed, until the pointer lets go */
	let textAt: AskPoint | null = null;
	let field = $state<HTMLInputElement>();
	/** a mark being moved, or resized by one of its handles: where it was, and where the pointer went down */
	let gesture = $state<{ id: string; orig: Mark; from: Bounds; handle: Handle | null; down: AskPoint; moved: boolean; pointer: number } | null>(null);

	type Handle = 'e' | 'n' | 'ne' | 'nw' | 's' | 'se' | 'sw' | 'w';
	const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
	/** where each handle sits on the box, as 0, 0.5 or 1 of its width and height */
	const AT: Record<Handle, [number, number]> = { e: [1, 0.5], n: [0.5, 0], ne: [1, 0], nw: [0, 0], s: [0.5, 1], se: [1, 1], sw: [0, 1], w: [0, 0.5] };
	const CURSOR: Record<Handle, string> = { e: 'ew-resize', n: 'ns-resize', ne: 'nesw-resize', nw: 'nwse-resize', s: 'ns-resize', se: 'nwse-resize', sw: 'nesw-resize', w: 'ew-resize' };
	const FULL = `That is the most marks for one drawing (${ASK_PICTURE.MAX_STROKES}). Add them to the chat first.`;

	const toFraction = (p: AskPoint): AskPoint => ({ x: Math.min(1, Math.max(0, p.x / (width || 1))), y: Math.min(1, Math.max(0, p.y / (height || 1))) });
	const id = () => crypto.randomUUID();
	const base = { note: '', page: 1 } as const;

	function at(event: PointerEvent): AskPoint {
		const rect = (root as HTMLElement).getBoundingClientRect();

		return { x: Math.min(rect.width, Math.max(0, event.clientX - rect.left)), y: Math.min(rect.height, Math.max(0, event.clientY - rect.top)) };
	}

	const rubber = $derived.by(() => {
		if (mode !== 'area') return null;

		if (drag) return boxFromPoints(drag.a, drag.b, width, height);

		return kbStart && cross ? boxFromPoints(kbStart, cross, width, height) : null;
	});

	/** the shape being drawn, as a mark, from a drag or the keyboard's two points (pixels) */
	function draftOf(tool: ShapeTool, a: AskPoint, b: AskPoint): Mark {
		const fa = toFraction(a);
		const fb = toFraction(b);
		const look = { colour: ink.colour, thick: ink.thick };

		return tool === 'line' || tool === 'arrow' ? { ...base, ...look, from: fa, id: 'draft', kind: tool, to: fb } : { ...base, ...look, a: fa, b: fb, id: 'draft', kind: tool };
	}

	const draft = $derived.by(() => {
		if (!isShapeTool(mode)) return null;

		if (drag) return draftOf(mode, drag.a, drag.b);

		return kbStart && cross ? draftOf(mode, kbStart, cross) : null;
	});

	/** a shape needs a drag of at least a few pixels: a click makes nothing */
	const drawn = (a: AskPoint, b: AskPoint) => Math.hypot(b.x - a.x, b.y - a.y) >= minBoxPx;

	function put(mark: Mark): void {
		if (!ink.add(mark)) onnote(FULL);
	}

	function finishShape(tool: ShapeTool, a: AskPoint, b: AskPoint, moved: boolean): void {
		if (drawn(a, b)) put({ ...draftOf(tool, a, b), id: id() });
		else if (moved) onnote('Drag a bit further to draw it.');
	}

	function openText(p: AskPoint): void {
		typing = { at: toFraction(p), value: '' };
		void tick().then(() => field?.focus());
	}

	function closeText(keep: boolean): void {
		const t = typing;

		typing = null;

		const value = t?.value.trim() ?? '';

		if (t && keep && value) put({ ...base, ...{ colour: ink.colour, thick: ink.thick }, at: t.at, id: id(), kind: 'text', note: value.slice(0, ASK_INK.MAX_TEXT) });
	}

	function placeStep(p: AskPoint): void {
		put({ ...base, at: toFraction(p), id: id(), kind: 'step', n: nextStep(ink.marks) });
	}

	function down(event: PointerEvent) {
		if (mode === 'select' || event.button !== 0 || activePointer !== null) return;

		// a field that is open takes what was typed before anything new starts
		if (typing) closeText(true);

		try {
			root?.setPointerCapture(event.pointerId);
		} catch {
			// a pointer that already ended cannot be captured: the events still reach the layer
		}

		activePointer = event.pointerId;
		const p = at(event);

		if (mode === 'area' || isShapeTool(mode)) {
			drag = { a: p, b: p, moved: false };

			return;
		}

		if (mode === 'step') {
			activePointer = null;
			placeStep(p);

			return;
		}

		if (mode === 'text') {
			// the field opens when the pointer lets go: the press itself would hand the focus to this layer and close the field again
			ink.selected = null;
			textAt = p;

			return;
		}

		if (pens.length >= maxStrokes) {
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

	function penMark(points: AskStroke): Mark {
		return { ...base, id: id(), kind: 'pen', points };
	}

	function up(event: PointerEvent) {
		if (event.pointerId !== activePointer) return;

		activePointer = null;

		if (textAt) {
			const where = textAt;

			textAt = null;
			openText(where);

			return;
		}

		if (drag) {
			// the last position counts even when no move came with it (a quick flick)
			const b = at(event);
			const box = boxFromPoints(drag.a, b, width, height);
			const moved = drag.moved || Math.abs(b.x - drag.a.x) + Math.abs(b.y - drag.a.y) > 3;
			const a = drag.a;

			drag = null;

			if (isShapeTool(mode)) {
				finishShape(mode, a, b, moved);

				return;
			}

			if (tooSmall(box)) {
				if (moved) onnote('Drag a bigger box.');
			} else onarea(box);

			return;
		}

		if (live) {
			const last = toFraction(at(event));

			if (totalPoints() < maxTotalPoints && (live.length > 1 || last.x !== live[0].x || last.y !== live[0].y)) live = [...live, last];

			// one tap is a dot: two equal points draw it with the round caps
			put(penMark(live.length === 1 ? [live[0], live[0]] : live));
			live = null;
		}
	}

	function cancel(event?: PointerEvent) {
		// a second finger's cancel is not the first finger's
		if (event && event.pointerId !== activePointer) return;

		activePointer = null;
		textAt = null;
		drag = null;
		live = null;
		kbStart = null;
	}

	/** the keyboard cross: moved by an arrow; true when the key was one */
	function crossKey(event: KeyboardEvent): boolean {
		cross ??= { x: width / 2, y: height / 2 };

		const moved = moveCrosshair(cross, event.key, event.shiftKey, width, height);

		if (!moved) return false;

		event.preventDefault();
		cross = moved;

		return true;
	}

	/** Escape with nothing in progress leaves the tool; with a card's detail open it is the detail's Escape and is left to it */
	function leave(event: KeyboardEvent) {
		if (askStore.opened || document.querySelector('[data-testid="ask-detail"]')) return;

		event.preventDefault();
		event.stopPropagation();
		onexit?.();
	}

	function keydown(event: KeyboardEvent) {
		// the keys every tool shares: Cmd or Ctrl+Z (Shift: Redo) and Delete for the picked mark
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
			event.preventDefault();
			if (event.shiftKey) ink.redo();
			else ink.undo();

			return;
		}

		if ((event.key === 'Delete' || event.key === 'Backspace') && ink.selected) {
			event.preventDefault();
			ink.remove();

			return;
		}

		if (mode === 'draw') {
			cross ??= { x: width / 2, y: height / 2 };

			if (event.key === ' ' && !event.metaKey && !event.ctrlKey) {
				// a point of the stroke being made with the keys (the same cross as Area): the pen without a pointer
				event.preventDefault();

				if (!live && pens.length >= maxStrokes) onnote(`That is the most strokes for one drawing (${maxStrokes}). Add the drawing first.`);
				else if (totalPoints() < maxTotalPoints) live = [...(live ?? []), toFraction(cross)];

				return;
			}

			if (event.key === 'Enter' && live) {
				// Enter ends the stroke being made; the next Enter (with none being made) adds the marks
				event.preventDefault();
				put(penMark(live.length === 1 ? [live[0], live[0]] : live));
				live = null;
			} else if (event.key === 'Enter' && ink.has) {
				event.preventDefault();
				onadd();
			} else if (event.key === 'Escape') {
				// the stroke being made first, then the tool
				if (live) {
					event.preventDefault();
					event.stopPropagation();
					live = null;
				} else leave(event);
			} else crossKey(event);

			return;
		}

		if (mode === 'step' || mode === 'text') {
			if (event.key === 'Enter') {
				event.preventDefault();
				cross ??= { x: width / 2, y: height / 2 };
				if (mode === 'step') placeStep(cross);
				else openText(cross);
			} else if (event.key === 'Escape') leave(event);
			else crossKey(event);

			return;
		}

		if (mode !== 'area' && !isShapeTool(mode)) return;

		cross ??= { x: width / 2, y: height / 2 };

		if (event.key === 'Enter') {
			event.preventDefault();

			if (!kbStart) {
				kbStart = cross;

				return;
			}

			const start = kbStart;

			kbStart = null;

			if (isShapeTool(mode)) {
				finishShape(mode, start, cross, true);

				return;
			}

			const box = boxFromPoints(start, cross, width, height);

			if (tooSmall(box)) onnote('Move the cross further to make a bigger box.');
			else onarea(box);

			return;
		}

		if (event.key === 'Escape') {
			// a box or shape being made first, then the tool
			if (kbStart || drag) {
				event.preventDefault();
				event.stopPropagation();
				cancel();
			} else leave(event);

			return;
		}

		crossKey(event);
	}

	// leaving a tool drops what was half made
	$effect(() => {
		void mode;
		untrack(() => {
			// a tool change in the middle of a drag lets go of the pointer, or the stage would wait for it forever
			activePointer = null;

			if (mode !== 'text' && typing) closeText(true);

			drag = null;
			kbStart = null;
			cross = null;
			live = null;
		});
	});

	// ---- Select: pick, move and resize a mark of the drawing ----

	const picked = $derived(ink.marks.find((m) => m.id === ink.selected) ?? null);
	const bounds = $derived(picked ? markBounds(picked) : null);
	/** a point (a Step or a label) cannot be stretched: it has an outline but no handles */
	const stretchable = $derived(picked !== null && picked.kind !== 'step' && picked.kind !== 'text' && picked.kind !== 'note');

	function grab(event: PointerEvent, mark: Mark, handle: Handle | null) {
		if (event.button !== 0 || gesture) return;

		event.stopPropagation();
		ink.selected = mark.id;

		const target = event.currentTarget as Element;

		try {
			target.setPointerCapture(event.pointerId);
		} catch {
			// a pointer that already ended cannot be captured
		}

		const rect = (root as HTMLElement).getBoundingClientRect();

		gesture = { down: { x: event.clientX - rect.left, y: event.clientY - rect.top }, from: markBounds(mark), handle, id: mark.id, moved: false, orig: mark, pointer: event.pointerId };
	}

	function dragMark(event: PointerEvent) {
		const g = gesture;

		if (!g || event.pointerId !== g.pointer || !root) return;

		const rect = root.getBoundingClientRect();
		const dx = (event.clientX - rect.left - g.down.x) / (width || 1);
		const dy = (event.clientY - rect.top - g.down.y) / (height || 1);

		if (!g.moved && Math.abs(dx * width) + Math.abs(dy * height) <= 3) return;

		gesture = { ...g, moved: true };
		const next = g.handle ? resizeMark(g.orig, g.from, resized(g.from, g.handle, dx, dy)) : shiftMark(g.orig, dx, dy);

		ink.preview(ink.marks.map((m) => (m.id === g.id ? next : m)));
	}

	/** the box with the edge of a handle moved; dragged past the other side it flips and stays a box */
	function resized(from: Bounds, handle: Handle, dx: number, dy: number): Bounds {
		let x1 = from.x;
		let y1 = from.y;
		let x2 = from.x + from.w;
		let y2 = from.y + from.h;

		if (handle.includes('w')) x1 += dx;
		if (handle.includes('e')) x2 += dx;
		if (handle.includes('n')) y1 += dy;
		if (handle.includes('s')) y2 += dy;

		const clamp = (n: number) => Math.min(1, Math.max(0, n));

		return { h: Math.abs(clamp(y2) - clamp(y1)), w: Math.abs(clamp(x2) - clamp(x1)), x: Math.min(clamp(x1), clamp(x2)), y: Math.min(clamp(y1), clamp(y2)) };
	}

	function dropMark(event: PointerEvent) {
		const g = gesture;

		if (!g || event.pointerId !== g.pointer) return;

		gesture = null;

		if (g.moved) ink.commitPreview();
		else ink.cancelPreview();
	}

	// the live preview of a pen stroke or a mark moved: pens are drawn as polylines of fractions, the rest as the shapes the burn-in draws
	const marks = $derived<AskMark[]>([...words, ...markers.map((m) => ({ box: m.box, hot: hot === m.id, id: m.id, n: m.n, strokes: m.strokes }))]);
	const points = (s: AskStroke) => s.map((p) => `${p.x},${p.y}`).join(' ');
	const pct = (n: number) => `${n * 100}%`;
	/** a pen line's width on screen, in pixels: the unit of a picture of this size, thinner or thicker */
	const penWidth = (m: Mark) => ({ 1: 2, 2: 3, 3: 5 })[m.thick ?? 2];
	/** every pen line: the strokes made, and the one being drawn in the ink in hand */
	const lines = $derived([
		...pens.map((m) => ({ colour: m.colour ?? ASK_INK.palette[0], id: m.id, points: m.points, w: penWidth(m) })),
		...(live ? [{ colour: ink.colour, id: 'live', points: live, w: penWidth({ ...base, id: 'live', kind: 'pen', points: [], thick: ink.thick }) }] : [])
	]);
	const hint = $derived(
		mode === 'area'
			? `Area tool on ${label}. Arrow keys move the cross, Enter starts a box and Enter again finishes it, Escape cancels.`
			: mode === 'draw'
				? `Pen on ${label}. Draw with a mouse, a finger or a pen, or with the keys: arrow keys move the cross, Space puts a point down, Enter ends the stroke, Enter again adds the marks to the chat. Escape drops the stroke, then leaves the pen, Command Z takes back a mark.`
				: mode === 'step'
					? `Step tool on ${label}. Click to put the next number. With the keys: arrow keys move the cross, Enter puts the number there, Escape leaves the tool.`
					: mode === 'text'
						? `Text tool on ${label}. Click to type a short note. With the keys: arrow keys move the cross, Enter opens the field there, Escape leaves the tool.`
						: `${mode === 'box' ? 'Rectangle' : mode[0].toUpperCase() + mode.slice(1)} tool on ${label}. Drag to draw it, or with the keys: arrow keys move the cross, Enter starts it and Enter again finishes it, Escape cancels, then leaves the tool.`
	);
	/** a point that can be picked, as a transparent target the size of the mark's line plus a margin for a finger */
	const REACH = 16;
	const labelBox = (size: number, text: string) => ({ h: size * 1.4, w: Math.max(size, textWidth(text, size)) });
	const KIND_NAME: Record<Mark['kind'], string> = { arrow: 'Arrow', box: 'Rectangle', ellipse: 'Ellipse', highlight: 'Highlight', line: 'Line', note: 'Note', pen: 'Pen stroke', step: 'Step', text: 'Text note' };

	/** a mark picked and removed from the keyboard: Enter or Space picks it (it is picked when focused), Delete takes it away, Escape lets go */
	function hitKey(event: KeyboardEvent, m: Mark) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			ink.selected = m.id;
		} else if (event.key === 'Delete' || event.key === 'Backspace') {
			event.preventDefault();
			ink.selected = m.id;
			ink.remove();
		} else if (event.key === 'Escape' && ink.selected) {
			event.preventDefault();
			event.stopPropagation();
			ink.selected = null;
		}
	}
</script>

<!-- the stage fills the picture. Its markers never take an event except a click on a number (and, with Select, a mark of its own); the layer that takes the pen and the keys exists only while a tool is on, so with Select the picture under it keeps every click, scroll and zoom -->
<div bind:clientHeight={height} bind:clientWidth={width} class="pointer-events-none absolute inset-0" data-mode={mode} data-testid="ask-stage">
	<AskMarks {marks} onopen={onopen} quiet={mode !== 'select'} />

	<!-- the pen's strokes (fractions of the picture, so zoom never moves them); the marks of earlier things are drawn by AskMarks -->
	<svg aria-hidden="true" class="absolute inset-0 size-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 1 1">
		{#each lines as s (s.id)}
			<polyline data-live-stroke data-pen-id={s.id} fill="none" points={points(s.points)} stroke={s.colour} stroke-linecap="round" stroke-linejoin="round" stroke-width={s.w} vector-effect="non-scaling-stroke" />
		{/each}
	</svg>

	<!-- the other shapes, drawn from the same description the burn-in uses, so what is seen is what is sent -->
	{#if width > 0 && height > 0 && (shapes.length > 0 || draft)}
		<svg aria-hidden="true" class="absolute inset-0 size-full overflow-visible" data-testid="ask-shapes" viewBox="0 0 {width} {height}">
			{#each shapes as m (m.id)}
				<AskMarkShape {height} mark={m} n={m.kind === 'step' ? m.n : null} {width} />
			{/each}

			{#if draft}
				<AskMarkShape {height} mark={draft} n={null} {width} />
			{/if}
		</svg>
	{/if}

	<!-- with Select a mark of the drawing can be picked and moved: a transparent target on each, nothing between them takes an event -->
	{#if mode === 'select' && width > 0 && height > 0 && ink.marks.length > 0}
		<svg class="pointer-events-none absolute inset-0 size-full overflow-visible" data-testid="ask-hits" viewBox="0 0 {width} {height}">
			{#each ink.marks as m (m.id)}
				{#each primitives(m, m.kind === 'step' ? m.n : null, width, height) as p, i (i)}
					{#if p.t === 'poly'}
						<polyline class="pointer-events-auto cursor-move" aria-label="{KIND_NAME[m.kind]} (Delete removes it)" onfocus={() => (ink.selected = m.id)} onkeydown={(e) => hitKey(e, m)} role="button" tabindex="0" data-hit={m.id} fill="none" onpointerdown={(e) => grab(e, m, null)} onpointermove={dragMark} onpointerup={dropMark} onpointercancel={dropMark} pointer-events="stroke" points={p.points.map(([x, y]) => `${x},${y}`).join(' ')} stroke="transparent" stroke-width={p.width + REACH} />
					{:else if p.t === 'rect'}
						<rect class="pointer-events-auto cursor-move" aria-label="{KIND_NAME[m.kind]} (Delete removes it)" onfocus={() => (ink.selected = m.id)} onkeydown={(e) => hitKey(e, m)} role="button" tabindex="0" data-hit={m.id} fill="none" height={p.h} onpointerdown={(e) => grab(e, m, null)} onpointermove={dragMark} onpointerup={dropMark} onpointercancel={dropMark} pointer-events="stroke" stroke="transparent" stroke-width={p.width + REACH} width={p.w} x={p.x} y={p.y} />
					{:else if p.t === 'ellipse'}
						<ellipse class="pointer-events-auto cursor-move" aria-label="{KIND_NAME[m.kind]} (Delete removes it)" onfocus={() => (ink.selected = m.id)} onkeydown={(e) => hitKey(e, m)} role="button" tabindex="0" cx={p.cx} cy={p.cy} data-hit={m.id} fill="none" onpointerdown={(e) => grab(e, m, null)} onpointermove={dragMark} onpointerup={dropMark} onpointercancel={dropMark} pointer-events="stroke" rx={p.rx} ry={p.ry} stroke="transparent" stroke-width={p.width + REACH} />
					{:else if p.t === 'badge'}
						<circle class="pointer-events-auto cursor-move" aria-label="{KIND_NAME[m.kind]} (Delete removes it)" onfocus={() => (ink.selected = m.id)} onkeydown={(e) => hitKey(e, m)} role="button" tabindex="0" cx={p.x} cy={p.y} data-hit={m.id} fill="transparent" onpointerdown={(e) => grab(e, m, null)} onpointermove={dragMark} onpointerup={dropMark} onpointercancel={dropMark} pointer-events="all" r={p.r + 6} />
					{:else}
						{@const box = labelBox(p.size, p.text)}
						<rect class="pointer-events-auto cursor-move" aria-label="{KIND_NAME[m.kind]} (Delete removes it)" onfocus={() => (ink.selected = m.id)} onkeydown={(e) => hitKey(e, m)} role="button" tabindex="0" data-hit={m.id} fill="transparent" height={box.h} onpointerdown={(e) => grab(e, m, null)} onpointermove={dragMark} onpointerup={dropMark} onpointercancel={dropMark} pointer-events="all" width={box.w} x={p.x} y={p.y} />
					{/if}
				{/each}
			{/each}
		</svg>
	{/if}

	<!-- the picked mark: a thin outline of its box, and eight square handles (corners and middles of the sides) to resize it -->
	{#if picked && bounds && !(mode === 'select' && ink.marks.length === 0)}
		<div
			style:height={pct(bounds.h)}
			style:left={pct(bounds.x)}
			style:top={pct(bounds.y)}
			style:width={pct(bounds.w)}
			class="pointer-events-none absolute border border-(--ask-handle)"
			data-selected={picked.id}
			data-testid="ask-selection"
		></div>

		{#if stretchable}
			{#each HANDLES as h (h)}
				<div
					style:cursor={CURSOR[h]}
					style:left="calc({pct(bounds.x + bounds.w * AT[h][0])} - 12px)"
					style:top="calc({pct(bounds.y + bounds.h * AT[h][1])} - 12px)"
					class="pointer-events-auto absolute z-[6] flex size-6 items-center justify-center"
					data-handle={h}
					data-testid="ask-handle"
					onpointercancel={dropMark}
					onpointerdown={(e) => grab(e, picked, h)}
					onpointermove={dragMark}
					onpointerup={dropMark}
					role="presentation"
					style:touch-action="none"
				>
					<span class="size-2 border border-white bg-(--ask-handle)"></span>
				</div>
			{/each}
		{/if}
	{/if}

	{#if mode !== 'select'}
		<!-- an application region on purpose: it takes the pen and the arrow keys (Area and the drawing tools), which the page's own keys must not -->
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

			{#if focused && cross}
				<div style:left="{cross.x}px" aria-hidden="true" class="pointer-events-none absolute top-0 h-full w-px bg-primary" data-testid="ask-cross"></div>

				<div style:top="{cross.y}px" aria-hidden="true" class="pointer-events-none absolute left-0 h-px w-full bg-primary"></div>
			{/if}
		</div>
	{:else}
		<!-- with Select there is no layer: this empty element only gives `at()` its frame -->
		<div bind:this={root} aria-hidden="true" class="pointer-events-none absolute inset-0"></div>
	{/if}

	{#if typing}
		<input
			bind:this={field}
			bind:value={typing.value}
			style:left={pct(typing.at.x)}
			style:top={pct(typing.at.y)}
			style:border-color={ink.colour}
			aria-label="Text note on {label}"
			class="pointer-events-auto absolute z-[7] w-40 max-w-[80%] rounded-md border-2 bg-background px-2 py-1 text-body-sm text-foreground shadow-(--elevation-raised) outline-none"
			data-testid="ask-text-input"
			maxlength={ASK_INK.MAX_TEXT}
			onblur={() => closeText(true)}
			onkeydown={(e) => {
				e.stopPropagation();

				if (e.key === 'Enter') {
					e.preventDefault();
					closeText(true);
				} else if (e.key === 'Escape') {
					e.preventDefault();
					closeText(false);
				}
			}}
			placeholder="Type a note"
		/>
	{/if}
</div>
