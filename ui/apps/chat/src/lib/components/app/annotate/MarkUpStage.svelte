<script lang="ts">
	/**
	 * The picture with the marks over it. Pointer Events only, so a mouse, a trackpad, a finger and a pen share one path. The overlay stops the
	 * browser's own touch scrolling ONLY while a drawing tool is on (touch-action), so a phone can still scroll with no tool (docs/plans/annotate.md 3.4).
	 * Everything is stored as fractions of the picture, so a resize never moves a mark.
	 */
	import MarkShape from '#lib/components/app/annotate/MarkShape.svelte';
	import { markAt } from '#lib/utils/annotate/hit.ts';
	import {
		clamp01,
		type Mark,
		type MarkKind,
		numbered,
		type Point,
		pointsOf,
		shiftMark,
		simplifyPen
	} from '#lib/utils/annotate/model.ts';

	interface Props {
		src: string;
		/** the picture's own size in pixels */
		width: number;
		height: number;
		marks: Mark[];
		tool: MarkKind | null;
		selectedId: string | null;
		page: number;
		onadd: (mark: Mark) => void;
		onmove: (id: string, dx: number, dy: number) => void;
		onselect: (id: string | null) => void;
		/** 1 = the picture fits the room; more makes it bigger and the room scrolls */
		zoom?: number;
	}

	let { height, marks, onadd, onmove, onselect, page, selectedId, src, tool, width, zoom = 1 }: Props =
		$props();

	let box = $state<HTMLDivElement>();
	let room = $state({ h: 0, w: 0 });
	let draft = $state<Mark | null>(null);
	let moving = $state<{ id: string; at: Point; dx: number; dy: number } | null>(null);

	// the picture is shown as large as the room allows, never larger than itself
	const shown = $derived.by(() => {
		const fit = Math.min(1, room.w > 0 ? room.w / width : 1, room.h > 0 ? room.h / height : 1);
		const scale = fit * zoom;

		return {
			h: Math.max(1, Math.round(height * scale)),
			w: Math.max(1, Math.round(width * scale))
		};
	});

	const live = $derived.by(() => {
		const list = moving
			? marks.map((m) => (m.id === moving?.id ? shiftMark(m, moving.dx, moving.dy) : m))
			: marks;

		return draft ? [...list, draft] : list;
	});
	const rows = $derived(numbered(live));
	const selectedBox = $derived.by(() => {
		const mark = live.find((m) => m.id === selectedId);

		if (!mark) return null;

		const pts = pointsOf(mark);
		const xs = pts.map((p) => p.x * shown.w);
		const ys = pts.map((p) => p.y * shown.h);
		const pad = 14;

		return {
			h: Math.max(...ys) - Math.min(...ys) + pad * 2,
			w: Math.max(...xs) - Math.min(...xs) + pad * 2,
			x: Math.min(...xs) - pad,
			y: Math.min(...ys) - pad
		};
	});

	$effect(() => {
		if (!box) return;

		const watch = new ResizeObserver(() => {
			// the room the picture may use: inside the padding, so a picture that fits never makes the room scroll
			room = { h: Math.max(0, (box?.clientHeight ?? 0) - 16), w: Math.max(0, (box?.clientWidth ?? 0) - 16) };
		});

		watch.observe(box);

		return () => watch.disconnect();
	});

	function pointOf(e: PointerEvent): Point {
		const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();

		return {
			x: clamp01((e.clientX - r.left) / r.width),
			y: clamp01((e.clientY - r.top) / r.height)
		};
	}

	const newId = () => crypto.randomUUID();
	let origin: Point | null = null;

	function down(e: PointerEvent) {
		if (e.button !== 0 && e.pointerType === 'mouse') return;

		const p = pointOf(e);

		origin = p;

		if (tool === null) {
			const hit = markAt(
				marks.filter((m) => m.page === page),
				p,
				shown.w,
				shown.h,
				e.pointerType === 'touch' ? 28 : 14
			);

			onselect(hit?.id ?? null);

			if (hit) {
				moving = { at: p, dx: 0, dy: 0, id: hit.id };
				(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
			}

			return;
		}

		(e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);

		if (tool === 'note' || tool === 'text') {
			onadd({ at: p, id: newId(), kind: tool, note: '', page });
			origin = null;

			return;
		}

		const base = { id: newId(), note: '', page };

		draft =
			tool === 'arrow'
				? { ...base, from: p, kind: 'arrow', to: p }
				: tool === 'pen'
					? { ...base, kind: 'pen', points: [p] }
					: { ...base, a: p, b: p, kind: tool };
	}

	function move(e: PointerEvent) {
		const p = pointOf(e);

		if (moving && origin) {
			moving = { ...moving, dx: p.x - origin.x, dy: p.y - origin.y };

			return;
		}

		if (!draft) return;

		if (draft.kind === 'arrow') draft = { ...draft, to: p };
		else if (draft.kind === 'pen') draft = { ...draft, points: [...draft.points, p] };
		else if (draft.kind === 'box' || draft.kind === 'highlight') draft = { ...draft, b: p };
	}

	function up() {
		if (moving) {
			if (Math.abs(moving.dx) + Math.abs(moving.dy) > 0.002)
				onmove(moving.id, moving.dx, moving.dy);

			moving = null;
		}

		if (draft) {
			const done = draft;

			draft = null;

			const big = (a: Point, b: Point) =>
				Math.hypot((a.x - b.x) * shown.w, (a.y - b.y) * shown.h) > 8;

			if (done.kind === 'pen') {
				if (done.points.length > 2) onadd({ ...done, points: simplifyPen(done.points) });
			} else if (done.kind === 'arrow') {
				if (big(done.from, done.to)) onadd(done);
			} else if (done.kind === 'box' || done.kind === 'highlight') {
				if (big(done.a, done.b)) onadd(done);
			}
		}

		origin = null;
	}
</script>

<div
	bind:this={box}
	class="flex min-h-0 min-w-0 flex-1 overflow-auto bg-muted p-2"
	data-testid="markup-stage"
>
	<div
		class="relative m-auto shrink-0 shadow-(--elevation-raised)"
		data-testid="markup-picture"
		style="width: {shown.w}px; height: {shown.h}px;"
	>
		<img
			alt="The picture you are marking"
			class="absolute inset-0 size-full select-none"
			draggable="false"
			{src}
		/>

		<svg
			aria-label="{marks.length} {marks.length === 1
				? 'mark'
				: 'marks'} on the picture. The notes list is the text version."
			class="absolute inset-0 size-full {tool === null
				? 'cursor-default'
				: 'cursor-crosshair touch-none'}"
			data-testid="markup-svg"
			data-tool={tool ?? 'select'}
			onpointercancel={up}
			onpointerdown={down}
			onpointermove={move}
			onpointerup={up}
			role="img"
			viewBox="0 0 {shown.w} {shown.h}"
		>
			{#each rows as { mark, n } (mark.id)}
				{#if mark.page === page}
					<MarkShape height={shown.h} {mark} {n} width={shown.w} />
				{/if}
			{/each}

			{#if selectedBox}
				<rect
					data-testid="markup-selected"
					fill="none"
					height={selectedBox.h}
					rx="6"
					stroke="#ffffff"
					stroke-dasharray="6 4"
					stroke-width="2"
					width={selectedBox.w}
					x={selectedBox.x}
					y={selectedBox.y}
				/>

				<rect
					fill="none"
					height={selectedBox.h}
					rx="6"
					stroke="#1c1c1e"
					stroke-dasharray="6 4"
					stroke-dashoffset="5"
					stroke-width="1"
					width={selectedBox.w}
					x={selectedBox.x}
					y={selectedBox.y}
				/>
			{/if}
		</svg>
	</div>
</div>
