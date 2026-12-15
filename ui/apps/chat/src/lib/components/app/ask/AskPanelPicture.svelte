<script lang="ts">
	/**
	 * Area and Draw over words (docs/plans/select-and-ask.md 3.9, S6): wraps a text file, a Word file or a log in the side panel. Choosing Area or Draw takes a
	 * picture of exactly what the person sees of the panel (the desktop app pictures its OWN window's region: desktop/capture.js, never the screen), lays it
	 * over the words as a still, and puts the same stage on it as on any picture. Select puts the words back and the page scrolls and selects as usual. A card
	 * carries the picture cut from the still (the same caps and cut as every picture) AND the words under the box, read from the page itself. Outside the
	 * desktop app there is no picture to take, so the tools are not shown.
	 */
	import AskPill from '#lib/components/app/ask/AskPill.svelte';
	import AskStage, { type StageMarker } from '#lib/components/app/ask/AskStage.svelte';
	import { askAboutArea, askAboutMarks } from '#lib/services/ask-picture.service.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { openAskEditor } from '#lib/stores/ask-float.svelte.ts';
	import type { AskBox } from '#lib/types/index.ts';
	import { AskInk, type InkTool } from '#lib/utils/ask/ink.svelte.ts';
	import { type PictureSurface, sameSurface } from '#lib/utils/ask/picture-item.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { touchesWords } from '#lib/utils/ask/words-changed.ts';
	import { wordsUnder } from '#lib/utils/ask/words-under.ts';
	import { type PanelRegion, panelRegion } from '#lib/utils/picture/panel.ts';
	import { page } from '$app/state';
	import { onDestroy, type Snippet, tick, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';

	const FAILED = "Margin could not take a picture of this panel. Select the words instead, or try again.";
	const CHANGED = 'The words moved or changed, so the still picture was dropped. Choose Area or Draw again.';
	const RESIZED = 'The panel changed size, so the still picture was dropped. Choose Area or Draw again.';
	const MOVED = 'The panel changed while the picture was being taken, so it was dropped. Choose Area or Draw again.';
	/** how many more pictures are taken while the last two differ */
	const STILL_RETRIES = 3;
	const SIDE_PANEL = '[data-testid="side-panel"]';

	interface Props {
		surface: PictureSurface;
		children: Snippet;
		/** told when a still goes on or off, so a view that reloads by itself (a log that follows) can wait */
		onstill?: (on: boolean) => void;
	}

	let { children, onstill, surface }: Props = $props();
	/** only the desktop app can picture its own window */
	const available = typeof window !== 'undefined' && Boolean(window.desktop?.capture);
	let region = $state<HTMLElement>();
	/** the words themselves (not the still): watched for a change while the still is on */
	let words = $state<HTMLElement>();
	let shield = $state<HTMLElement>();
	/** the marks being made on the still, and the tool in hand */
	const ink = new AskInk();
	let busy = $state(false);
	let note = $state('');
	/** the still on the words: the decoded picture and the size of the region it shows */
	let frozen = $state<{ img: HTMLImageElement; width: number; height: number } | null>(null);
	/** the cards made over this still (their markers show on it; a new still starts clean, because the words may have scrolled) */
	let mine = $state<string[]>([]);

	const key = $derived(askTarget(chatIdOnPage(page.route.id, page.params.id)).key);
	const surfaceKey = $derived(`${surface.from}|${surface.where}|${surface.title}|${surface.version ?? ''}`);
	const markers = $derived<StageMarker[]>(
		frozen
			? askStore
					.items(key)
					.flatMap((item, i) => (item.at.box && mine.includes(item.id) && sameSurface(item, surface) ? [{ box: item.at.box, id: item.id, n: i + 1, strokes: item.kind === 'drawing' ? item.strokes : undefined }] : []))
			: []
	);

	const view = () => ({ height: window.innerHeight, width: window.innerWidth });

	/** where the region is now, in the window's pixels */
	function nowRegion(): PanelRegion | null {
		return region ? panelRegion(region.getBoundingClientRect(), view()) : null;
	}

	const sameRegion = (a: PanelRegion, b: PanelRegion) => (['x', 'y', 'width', 'height'] as const).every((k) => Math.abs(a[k] - b[k]) <= 1);

	/** the still goes (the marks stay, so Done can offer an Undo) */
	function thaw() {
		frozen = null;
		mine = [];
	}

	/** the still goes and the marks with it: they were made on a picture that is no longer true */
	function drop() {
		thaw();
		ink.discard();
	}

	/** Takes the picture of what is on screen BEFORE the still is laid over it (so the still is not in the picture). */
	async function freeze(): Promise<boolean | 'moved'> {
		const at = nowRegion();
		const bridge = window.desktop?.capture;

		if (!at || !bridge) return false;

		const panel = region?.closest(SIDE_PANEL);
		const within = panel ? (panelRegion(panel.getBoundingClientRect(), view()) ?? undefined) : undefined;
		const ask = () => bridge.panel({ ...at, ...(within ? { within } : {}) });
		let made = await ask();

		// The window hands back the last frame it PAINTED, and the page lays out (the toolbar wrapping to a second row) a moment before that frame is painted: a
		// picture taken straight after the layout can be of where the words were (seen at every width and zoom, about one toolbar row too high). So a picture is
		// kept only once the next one is the same; a panel that never settles keeps the last.
		for (let again = 0; again < STILL_RETRIES && made.ok && made.url; again++) {
			const next = await ask();

			if (!next.ok || !next.url) return false;

			const settled = next.url === made.url;

			made = next;

			if (settled) break;
		}

		if (!made.ok || !made.url) return false;

		// the region is measured again now the picture is back: a zoom or a resize in between means the picture is of another place than the one measured
		const after = nowRegion();

		if (!after || !sameRegion(after, at)) {
			toast.info(MOVED);

			return 'moved';
		}

		const img = new Image();

		try {
			img.src = made.url;
			await img.decode();
		} catch {
			return false;
		}

		frozen = { height: at.height, img, width: at.width };

		return true;
	}

	async function settle(next: InkTool, keepMarks = false) {
		if (busy) return;

		if (next === 'select') {
			// with marks on the still, Select picks and moves them (the still stays; Done gives the words back); with none it is the words again
			if (frozen && ink.has) {
				ink.tool = next;

				return;
			}

			drop();
			ink.tool = next;

			return;
		}

		if (!frozen) {
			// a new still starts with no marks (what Done dropped is not brought back by Undo onto another picture), except the one Undo of Done
			if (!keepMarks) ink.reset();

			busy = true;
			// the pill is hidden BEFORE the picture is taken, so it is not in the picture, and the panel is the size it stays while the still is on
			ink.tool = next;
			await tick();
			await new Promise<void>((done) => requestAnimationFrame(() => done()));

			try {
				const taken = await freeze();

				if (taken !== true) {
					ink.tool = 'select';

					if (taken === false) toast.info(FAILED);
				}
			} finally {
				busy = false;
			}

			return;
		}

		ink.tool = next;
	}

	/** Done: the still goes and the words are back; marks not added are dropped (and said) */
	function done() {
		// the still goes and the words are back; marks that were not added are dropped, and Undo takes a new still and puts them back
		ink.dropForDone(async () => {
			await settle('draw', true);
			ink.undo();
		});
		thaw();
		ink.tool = 'select';
	}

	/** the cards made by this call are the ones whose markers show on the still */
	async function remember(add: () => Promise<boolean>): Promise<boolean> {
		const before = new Set(askStore.items(key).map((i) => i.id));
		const added = await add();

		mine = [...mine, ...askStore.items(key).filter((i) => !before.has(i.id)).map((i) => i.id)];

		return added;
	}

	function ask() {
		const live = nowRegion();

		return frozen && live ? { frame: () => shield, img: frozen.img, onadded: (id: string) => (mine = [...mine, id]), surface, under: (box: AskBox) => wordsUnder(box, live, shield ?? null) } : null;
	}

	async function addMarks() {
		await ink.guard(async () => {
			const target = ask();
			const marks = ink.marks;

			if (!target || marks.length === 0) return;

			// the marks go only when the card is really added (Esc keeps them)
			await askAboutMarks({ ...target, onadded: (id: string) => { mine = [...mine, id]; ink.reset(); } }, marks);
		});
	}

	async function area(box: AskBox) {
		const target = ask();

		if (target) await remember(() => askAboutArea(target, box));
	}

	function said(text: string) {
		note = text;
		toast.info(text);
	}

	// another file or log starts from nothing
	$effect(() => {
		void surfaceKey;
		untrack(() => {
			drop();
			ink.tool = 'select';
		});
	});

	// a still is a picture of one size: when the panel is another size the words are not where the still says
	// the still is a picture of one moment and the words under a box are read live: the moment the words scroll or change, the two no longer agree, so the still goes
	$effect(() => {
		if (!frozen || !words) return;

		const gone = () => {
			drop();
			ink.tool = 'select';
			toast.info(CHANGED);
		};
		// only the words count: a card removed below them, or a marker renumbered over them, does not move a word
		const watch = new MutationObserver((records) => {
			if (touchesWords(records)) gone();
		});

		watch.observe(words, { characterData: true, childList: true, subtree: true });
		words.addEventListener('scroll', gone, { capture: true });

		return () => {
			watch.disconnect();
			words?.removeEventListener('scroll', gone, { capture: true });
		};
	});

	$effect(() => {
		onstill?.(frozen !== null);
	});

	$effect(() => {
		if (!region || typeof ResizeObserver === 'undefined') return;

		const watch = new ResizeObserver(() => {
			const at = nowRegion();

			if (frozen && (!at || Math.abs(at.width - frozen.width) > 1 || Math.abs(at.height - frozen.height) > 1)) {
				drop();
				ink.tool = 'select';
				toast.info(RESIZED);
			}
		});

		watch.observe(region);

		return () => watch.disconnect();
	});

	// another chat: the marks were made for the cards of the one before, so marks not added are dropped, with a line
	let lastChat: string | null = null;

	$effect(() => {
		const now = key;

		untrack(() => {
			if (lastChat !== null && lastChat !== now) ink.discard();

			lastChat = now;
		});
	});

	onDestroy(drop);
</script>

<div class="flex h-full min-h-0 flex-1 flex-col" data-testid="ask-panel">
	<div bind:this={region} class="relative flex min-h-0 flex-1 flex-col" data-testid="ask-panel-region">
		<div bind:this={words} class="flex min-h-0 flex-1 flex-col" data-testid="ask-panel-words">
			{@render children()}
		</div>

		{#if available}
			<AskPill draw={frozen !== null} float="fixed" hidden={busy} {ink} onadd={() => void addMarks()} ondone={done} ontool={(next) => void settle(next)} ready={!busy} selectHint="Read and select the words again" />
		{/if}

		{#if frozen}
			<div bind:this={shield} class="absolute inset-0 z-10 bg-background" data-testid="ask-panel-still">
				<img alt="A still of the panel" class="block size-full select-none" data-testid="ask-panel-img" draggable="false" src={frozen.img.src} />
				<AskStage hot={askStore.hovered} {ink} label="The panel" {markers} mode={ink.tool} onadd={() => void addMarks()} onarea={(box) => void area(box)} onexit={() => void settle('select')} onnote={said} onopen={openAskEditor} />
			</div>
		{/if}
	</div>

	<p aria-live="polite" class="sr-only" role="status">{note}</p>
</div>
