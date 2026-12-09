<script lang="ts">
	/**
	 * A PDF read one page at a time (docs/plans/annotate.md 5.2): the page on a canvas at the zoom you chose, pdf.js's text layer over it so words can be
	 * selected and copied, Previous / Next, zoom, and the marks already made on it (read-only here; the Mark up button in the header opens the layer).
	 * Only the page on screen is drawn, so a 200-page file costs nothing until you move.
	 */
	import MarkShape from '#lib/components/app/annotate/MarkShape.svelte';
	import MarkUpPages from '#lib/components/app/annotate/MarkUpPages.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { annotateStore } from '#lib/stores/annotate.svelte.ts';
	import { numbered } from '#lib/utils/annotate/model.ts';
	import { loadPdfjs } from '#lib/utils/pdf-processing.ts';
	import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
	import { onMount } from 'svelte';

	interface Props {
		/** the file's bytes (read again on Retry) */
		bytes: () => Promise<ArrayBuffer>;
		/** the Mark up surface's key, so the marks made in the layer show here */
		markKey: string;
		/** the page on screen: the parent reads it so Mark up opens on the same page */
		page?: number;
	}

	let { bytes, markKey, page = $bindable(1) }: Props = $props();

	let doc = $state.raw<PDFDocumentProxy | null>(null);
	let failed = $state(false);
	let zoom = $state(1);
	let room = $state(0);
	let drawn = $state({ h: 0, w: 0 });
	let holder = $state<HTMLDivElement>();
	let canvas = $state<HTMLCanvasElement>();
	let textLayer = $state<HTMLDivElement>();
	let task: RenderTask | null = null;

	// the marks come from the layer's store; they are read again whenever the layer closes
	const marks = $derived.by(() => {
		void annotateStore.surface;

		return annotateStore.history(markKey).marks;
	});
	const rows = $derived(numbered(marks));
	const here = $derived(marks.filter((m) => m.page === page).length);

	function open() {
		failed = false;
		doc = null;
		loadPdfjs()
			.then(async (pdfjs) => pdfjs.getDocument({ data: new Uint8Array((await bytes()).slice(0)) }).promise)
			.then((d) => (doc = d))
			.catch(() => (failed = true));
	}

	onMount(() => {
		open();

		return () => void doc?.destroy();
	});

	$effect(() => {
		if (!holder) return;

		const watch = new ResizeObserver(() => (room = Math.max(0, (holder?.clientWidth ?? 0) - 16)));

		watch.observe(holder);

		return () => watch.disconnect();
	});

	// draw the page on screen: the canvas, then the text layer, for the page and zoom asked for
	$effect(() => {
		const d = doc;
		const n = page;
		const z = zoom;
		const w = room;

		if (!d || !canvas || !textLayer || w <= 0) return;

		let stale = false;

		void (async () => {
			const pdfjs = await loadPdfjs();
			const p = await d.getPage(n);
			const base = p.getViewport({ scale: 1 });
			const viewport = p.getViewport({ scale: (w / base.width) * z });
			const dpr = window.devicePixelRatio || 1;
			const ctx = canvas?.getContext('2d');

			if (stale || !canvas || !textLayer || !ctx) return;

			canvas.width = Math.floor(viewport.width * dpr);
			canvas.height = Math.floor(viewport.height * dpr);
			drawn = { h: Math.round(viewport.height), w: Math.round(viewport.width) };
			task?.cancel();
			task = p.render({ canvas, canvasContext: ctx, transform: [dpr, 0, 0, dpr, 0, 0], viewport });
			textLayer.replaceChildren();
			textLayer.style.setProperty('--total-scale-factor', String(viewport.scale));

			await new pdfjs.TextLayer({
				container: textLayer,
				textContentSource: p.streamTextContent(),
				viewport
			}).render();
			await task.promise;
		})().catch(() => {
			// a render that was replaced by the next one is not an error
		});

		return () => {
			stale = true;
			task?.cancel();
		};
	});
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="pdf-viewer">
	{#if failed}
		<div class="p-3">
			<LoadError back={false} onretry={open} testid="pdf" what="this PDF" />
		</div>
	{:else if !doc}
		<div class="p-3"><SkeletonBlock class="h-64 w-full" /></div>
	{:else}
		<MarkUpPages
			count={doc.numPages}
			{here}
			onpage={(n) => (page = n)}
			onzoom={(z) => (zoom = z)}
			{page}
			{zoom}
		/>
	{/if}

	<div bind:this={holder} class="min-h-0 flex-1 overflow-auto bg-muted p-2" data-testid="pdf-scroll">
		<div
			class="relative m-auto shadow-(--elevation-raised)"
			data-testid="pdf-page"
			style="width: {drawn.w}px; height: {drawn.h}px;"
		>
			<canvas bind:this={canvas} class="absolute inset-0 size-full bg-white" data-testid="pdf-canvas"></canvas>

			<div bind:this={textLayer} class="pdf-text-layer" data-testid="pdf-text"></div>

			<svg
				aria-hidden="true"
				class="pointer-events-none absolute inset-0 size-full"
				data-testid="pdf-marks"
				viewBox="0 0 {drawn.w || 1} {drawn.h || 1}"
			>
				{#each rows as { mark, n } (mark.id)}
					{#if mark.page === page}
						<MarkShape height={drawn.h} {mark} {n} width={drawn.w} />
					{/if}
				{/each}
			</svg>
		</div>
	</div>
</div>

<style>
	.pdf-text-layer {
		position: absolute;
		inset: 0;
		overflow: clip;
		line-height: 1;
		text-size-adjust: none;
		transform-origin: 0 0;
		--min-font-size: 1;
		--text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
	}

	.pdf-text-layer :global(:is(span, br)) {
		position: absolute;
		color: transparent;
		white-space: pre;
		cursor: text;
		transform-origin: 0% 0%;
	}

	.pdf-text-layer :global(::selection) {
		background: rgba(79, 70, 229, 0.3);
	}
</style>
