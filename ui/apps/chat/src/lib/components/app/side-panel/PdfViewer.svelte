<script lang="ts">
	/**
	 * A PDF read one page at a time (docs/plans/annotate.md 5.2): the page on a canvas at the zoom you chose, pdf.js's text layer over it so words can be
	 * selected and copied, Previous / Next, zoom, and the marks already made on it (read-only here; the Mark up button in the header opens the layer).
	 * Only the page on screen is drawn, so a 200-page file costs nothing until you move.
	 *
	 * Select and ask (docs/plans/select-and-ask.md 3.7): when `ask` is given the page is a surface. Words selected in the text layer (one page at a time: the
	 * layer is the part, `data-ask-page` says which page) get the pill and Shift+Cmd+A; Area and Draw cut a picture from the page with the words under it;
	 * Ask about this page takes the whole page. Each becomes a card with its own comment, and keeps its number on its page in FRACTIONS of the page, so zoom
	 * and page changes never move it. The file is opened with nothing it asks for (utils/ask/pdf-open.ts): no PDF script, no links, no fetch.
	 */
	import MarkShape from '#lib/components/app/annotate/MarkShape.svelte';
	import MarkUpPages from '#lib/components/app/annotate/MarkUpPages.svelte';
	import type { AskMark } from '#lib/components/app/ask/AskMarks.svelte';
	import AskPill from '#lib/components/app/ask/AskPill.svelte';
	import AskStage, { type StageMarker } from '#lib/components/app/ask/AskStage.svelte';
	import AskWordMarks from '#lib/components/app/ask/AskWordMarks.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
	import { askAboutPdfArea, askAboutPdfMarks, askAboutPdfPage } from '#lib/services/ask-pdf.service.ts';
	import { annotateStore } from '#lib/stores/annotate.svelte.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { openAskEditor } from '#lib/stores/ask-float.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import type { AskItem } from '#lib/types/index.ts';
	import { AskInk, type InkTool } from '#lib/utils/ask/ink.svelte.ts';
	import { numbered } from '#lib/utils/annotate/model.ts';
	import { rangeAtOffsets } from '#lib/utils/ask/offset-range.ts';
	import { textLayerAllowed, viewScale } from '#lib/utils/ask/pdf.ts';
	import { createRealPdfSlot, overByteCap, PdfClosed, PdfTooBig } from '#lib/utils/ask/pdf-open.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { loadPdfjs } from '#lib/utils/pdf-processing.ts';
	import { PictureCutError } from '#lib/utils/picture/png.ts';
	import { stripInvisible } from '#lib/utils/pins-block.ts';
	import { page as route } from '$app/state';
	import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
	import { onMount, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';

	interface Props {
		/** the file's bytes (read again on Retry) */
		bytes: () => Promise<ArrayBuffer>;
		/** the Mark up surface's key, so the marks made in the layer show here */
		markKey: string;
		/** the page on screen: the parent reads it so Mark up opens on the same page */
		page?: number;
		/** the file as a surface for Ask about this: its name, path, `${modified}:${size}` and the picture dpi. Without it the viewer only reads. */
		ask?: { name: string; path: string; version?: string; dpi: number; size?: number; from?: 'pdf' | 'attachment' };
	}

	let { ask, bytes, markKey, page = $bindable(1) }: Props = $props();

	let doc = $state.raw<PDFDocumentProxy | null>(null);
	let failed = $state(false);
	let zoom = $state(1);
	let room = $state(0);
	let drawn = $state({ h: 0, w: 0 });
	let holder = $state<HTMLDivElement>();
	let canvas = $state<HTMLCanvasElement>();
	let textLayer = $state<HTMLDivElement>();
	let task: RenderTask | null = null;
	let pageBox = $state<HTMLDivElement>();
	/** the marks being made on this page, and the tool in hand */
	const ink = new AskInk();
	// goes up each time a page's text layer was drawn (the markers are put back from it)
	let rendered = $state(0);
	let renders = 0;
	let noText = $state(false);
	let tooMuch = $state(false);
	// the page the canvas and text layer on screen really show (0 while a page is being drawn): what a selection or a box names comes from here, never from `page`
	let drawnPage = $state(0);
	// pages found to hold more text runs than the cap (per open document): a zoom or a resize does not read them all again just to count them
	let floodedPages: number[] = [];
	let floodedDoc: PDFDocumentProxy | null = null;
	// the one PDF this viewer has: closed with the viewer, and before a Retry opens another
	const slot = createRealPdfSlot();
	let gone = false;
	let tooBig = $state(false);

	const chatKey = $derived(askTarget(chatIdOnPage(route.route.id, route.params.id)).key);
	// this file's selected things that sit on the page on screen, each with its number in the whole list
	const here_ask = $derived(
		ask
			? askStore
					.items(chatKey)
					.map((item, i) => ({ item, n: i + 1 }))
					.filter(({ item }) => item.source.from === (ask.from ?? 'pdf') && item.source.where === ask.path && item.at.page === drawnPage && (!item.source.version || item.source.version === ask.version))
			: []
	);

	// the areas, drawings and pages of this file on the page on screen, as the stage draws them (fractions of the page)
	const stageMarkers = $derived<StageMarker[]>(
		here_ask.flatMap(({ item, n }) => (item.kind !== 'words' && item.at.box ? [{ box: item.at.box, id: item.id, n, ...(item.strokes ? { strokes: item.strokes } : {}) }] : []))
	);

	// the words of this page that are still where they were selected (the page was drawn again or the text moved: the mark is hidden and the card stays)
	const wordItems = $derived(here_ask.filter(({ item }) => item.kind === 'words'));
	let wordMarks = $state<AskMark[]>([]);

	function wordsRange(item: AskItem): Range | null {
		const { end, start } = item.at;

		if (!textLayer || start === undefined || end === undefined || !item.quote) return null;

		const now = stripInvisible((textLayer.textContent ?? '').slice(start, end)).trim();

		return (item.cut ? now.startsWith(item.quote) : now === item.quote) ? rangeAtOffsets(textLayer, start, end) : null;
	}

	// the marks come from the layer's store; they are read again whenever the layer closes
	const marks = $derived.by(() => {
		void annotateStore.surface;

		return annotateStore.history(markKey).marks;
	});
	const rows = $derived(numbered(marks));
	const here = $derived(marks.filter((m) => m.page === page).length);

	function open() {
		failed = false;
		tooBig = false;
		doc = null;

		// over the cap by its listed size: nothing is downloaded
		if (overByteCap(ask?.size)) {
			tooBig = true;
			failed = true;

			return;
		}

		bytes()
			.then((b) => (gone ? undefined : slot.open(b)))
			.then((d) => {
				if (d && !gone) doc = d;
			})
			.catch((e: unknown) => {
				if (e instanceof PdfClosed || gone) return;

				tooBig = e instanceof PdfTooBig;
				failed = true;
			});
	}

	/** The page and zoom the person chose, after what they were drawing on this page is added (marks belong to one page). */
	async function goPage(n: number) {
		await addMarks();
		page = n;
	}

	function setTool(next: InkTool) {
		ink.tool = next;
	}

	const input = $derived.by(() => {
		const d = doc;

		return ask && d ? { ask, d } : null;
	});

	async function capture<T>(run: (i: { n: number; page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>; dpi: number; frame: () => Element | undefined; source: { from?: 'pdf' | 'attachment'; path: string; title: string; version?: string } }) => Promise<T>): Promise<T | undefined> {
		const now = input;

		if (!now) return undefined;

		// the page the canvas really shows: while the next page is still being drawn nothing is asked about
		const n = drawnPage;

		if (n < 1 || n !== page) return undefined;

		try {
			return await run({ dpi: now.ask.dpi, frame: () => pageBox, n, page: await now.d.getPage(n), source: { from: now.ask.from, path: now.ask.path, title: now.ask.name, version: now.ask.version } });
		} catch (e) {
			// a picture that could not be made says why in plain words; anything else is said plainly too, never a silent failure
			toast.info(e instanceof PictureCutError ? e.message : 'Margin could not read this page to ask about it.');

			return undefined;
		}
	}

	async function addMarks() {
		await ink.guard(async () => {
			const marks = ink.marks;

			if (marks.length === 0) return;

			// mid re-render (zoom, resize) nothing can be captured: the marks stay until the page is drawn again, they are never dropped silently
			if (drawnPage !== page) return;

			// the marks go only when the card is really added (Esc keeps them)
			await capture((i) => askAboutPdfMarks({ ...i, onadded: () => ink.reset() }, marks));
		});
	}

	/** Done: marks that were not added are dropped (with an Undo), and the pill goes back to Select */
	function done() {
		ink.dropForDone();
		ink.tool = 'select';
	}

	// another chat: the marks were made for the cards of the one before, so marks not added are dropped, with a line
	let lastChat: string | null = null;

	$effect(() => {
		const now = chatKey;

		untrack(() => {
			if (lastChat !== null && lastChat !== now) ink.discard();

			lastChat = now;
		});
	});

	onMount(() => {
		open();

		return () => {
			// another file or the panel closed: marks not added are dropped, with a line
			ink.discard();
			gone = true;
			slot.close();
		};
	});

	// a page kept from before may be past the end of a file that was rewritten shorter
	$effect(() => {
		if (doc && page > doc.numPages) page = Math.max(1, doc.numPages);
	});

	// "Show in panel" on a PDF card asks for its page: taken once the file is open
	$effect(() => {
		const want = sidePanel.wantPage;

		if (!doc || want === null) return;

		sidePanel.wantPage = null;
		void goPage(Math.min(Math.max(1, want), doc.numPages));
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

		drawnPage = 0;

		void (async () => {
			const pdfjs = await loadPdfjs();
			const p = await d.getPage(n);
			const base = p.getViewport({ scale: 1 });
			const dpr = window.devicePixelRatio || 1;
			// the page on screen never asks for a canvas bigger than the cap (a huge page, a big zoom)
			const viewport = p.getViewport({ scale: viewScale(base, w, z, dpr) });
			const ctx = canvas?.getContext('2d');

			if (stale || !canvas || !textLayer || !ctx) return;

			canvas.width = Math.floor(viewport.width * dpr);
			canvas.height = Math.floor(viewport.height * dpr);
			drawn = { h: Math.round(viewport.height), w: Math.round(viewport.width) };
			task?.cancel();
			task = p.render({ canvas, canvasContext: ctx, transform: [dpr, 0, 0, dpr, 0, 0], viewport });
			textLayer.replaceChildren();
			textLayer.style.setProperty('--total-scale-factor', String(viewport.scale));

			// the runs are counted first: a page of tens of thousands would build as many elements on every zoom, so past the cap there is no text layer
			if (floodedDoc !== d) {
				floodedDoc = d;
				floodedPages = [];
			}

			let content: Awaited<ReturnType<typeof p.getTextContent>> | null = null;

			if (!floodedPages.includes(n)) {
				content = await p.getTextContent();

				if (stale) return;

				if (!textLayerAllowed(content.items.length)) floodedPages.push(n);
			}

			tooMuch = content === null || !textLayerAllowed(content.items.length);

			if (content !== null && !tooMuch) await new pdfjs.TextLayer({ container: textLayer, textContentSource: content, viewport }).render();

			if (!stale) {
				noText = tooMuch || !(textLayer.textContent ?? '').trim();
				drawnPage = n;
				rendered = ++renders;
			}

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
			{#if tooBig}
				<p class="text-body-sm text-muted-foreground" data-testid="pdf-too-big">This PDF is too big to open here. Use the button at the top right to open it.</p>
			{:else}
				<LoadError back={false} onretry={open} testid="pdf" what="this PDF" />
			{/if}
		</div>
	{:else if !doc}
		<div class="p-3"><SkeletonBlock class="h-64 w-full" /></div>
	{:else}
		<MarkUpPages
			count={doc.numPages}
			{here}
			onpage={(n) => void goPage(n)}
			onzoom={(z) => (zoom = z)}
			{page}
			{zoom}
		/>

		{#if ask}
			{#if ink.tool === 'select' && noText}
				<p class="border-b border-border bg-background px-3 py-1 text-caption text-muted-foreground" data-testid="ask-pdf-no-text">{tooMuch ? 'This page has too much text to select here.' : 'This page has no text to select.'} Use Area or Pen, or Add to chat for the whole page.</p>
			{/if}
		{/if}
	{/if}

	<div bind:this={holder} class="min-h-0 flex-1 overflow-auto bg-muted p-2" data-testid="pdf-scroll">
		<div
			bind:this={pageBox}
			class="relative m-auto shadow-(--elevation-raised)"
			data-testid="pdf-page"
			style="width: {drawn.w}px; height: {drawn.h}px;"
		>
			<canvas bind:this={canvas} class="absolute inset-0 size-full bg-white" data-testid="pdf-canvas"></canvas>

			<div
				bind:this={textLayer}
				class="pdf-text-layer"
				data-ask-from={ask && drawnPage ? (ask.from ?? 'pdf') : undefined}
				data-ask-page={ask && drawnPage ? drawnPage : undefined}
				data-ask-part={ask && drawnPage ? ask.path : undefined}
				data-ask-title={ask ? ask.name : undefined}
				data-ask-version={ask?.version}
				data-ask-where={ask ? ask.path : undefined}
				data-testid="pdf-text"
			></div>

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

			{#if ask}
				<AskWordMarks bind:marks={wordMarks} drawn={rendered} frame={pageBox} items={wordItems} rangeFor={wordsRange} show={false} />

				{#if drawnPage === page}
					<AskStage
						hot={askStore.hovered}
						{ink}
						label={ask.name}
						markers={stageMarkers}
						minBoxFraction={ASK_PDF.MIN_BOX}
						mode={ink.tool}
						onadd={() => void addMarks()}
						onarea={(box) => void capture((i) => askAboutPdfArea(i, box))}
						onexit={() => (ink.tool = 'select')}
						onnote={(text) => toast.info(text)}
						onopen={openAskEditor}
						words={wordMarks}
					/>
				{/if}
			{/if}
		</div>

		{#if ask}
			<AskPill {ink} onadd={() => void addMarks()} ondone={done} ontool={setTool} onwhole={() => void ink.guard(() => capture((i) => askAboutPdfPage(i)))} ready={drawn.w > 0 && drawnPage === page} selectHint="Select words, then Ask about this" wholeLabel="Ask about this page" />
		{/if}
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
