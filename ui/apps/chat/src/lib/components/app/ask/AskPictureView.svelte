<script lang="ts">
	/**
	 * A picture in the side panel where the person can ask about all of it, an area of it, or a drawing on it (docs/plans/select-and-ask.md 3.6, 3.7). One
	 * component for an image file, a hidden browser's picture and a chat image opened in the panel. The picture is fetched ONCE and looked at before it is
	 * decoded (utils/picture/load.ts: too big, too many pixels, or not a picture is refused with a line); what is cut is cut from that same picture at its
	 * own resolution. A picture that is refused, or that turns out broken, is not shown at all (the browser would decode it): the tools are off and one line says why.
	 */
	import AskPill from '#lib/components/app/ask/AskPill.svelte';
	import AskStage, { type StageMarker } from '#lib/components/app/ask/AskStage.svelte';
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
	import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
	import { askAboutArea, askAboutMarks, askAboutPicture, type PictureAsk } from '#lib/services/ask-picture.service.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { openAskEditor } from '#lib/stores/ask-float.svelte.ts';
	import type { AskBox } from '#lib/types/index.ts';
	import { AskInk, type InkTool } from '#lib/utils/ask/ink.svelte.ts';
	import { type PictureSurface,sameSurface } from '#lib/utils/ask/picture-item.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { PICTURE_REFUSAL_TEXT } from '#lib/utils/picture/image-header.ts';
	import { type LoadedPicture,loadPicture } from '#lib/utils/picture/load.ts';
	import { page } from '$app/state';
	import { onDestroy, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';

	const FAILED_TEXT = 'This picture could not be read.';

	interface Props {
		surface: PictureSurface;
		/** where the picture is: the store, a data address or a blob address */
		url: string;
		alt: string;
		/** the picture fills the panel's width (a page picture) instead of showing at its own size */
		fill?: boolean;
		/** a click on the picture with Select on (the hidden browser takes clicks) */
		onpicture?: (event: MouseEvent) => void;
		imgTestid?: string;
		/** classes for the picture (a cursor, say) */
		imgClass?: string;
		/** around the picture */
		class?: string;
		/** on the whole view (a page picture that scrolls under its tools sets its height here) */
		rootClass?: string;
		/** the tool the picture opens with (the live browser's "An area of the page" opens on Area) */
		initialTool?: InkTool;
		/** the words a page has under a box of this picture (the live browser's frozen page); null refuses the Ask */
		words?: PictureAsk['words'];
		/** the pill's place: floating over the picture (default), or a slim strip under it (the live browser's still) */
		pill?: 'floating' | 'strip';
		/** Done (the pill's X): the surface that holds this view closes it */
		ondone?: () => void;
		/** the words of "ask about all of it" */
		wholeLabel?: string;
		/** the marks, when the holder keeps them across a closed view (the live browser's frozen page: Undo after Done brings them back) */
		ink?: AskInk;
	}

	let { alt, class: className = 'p-3', fill = false, imgClass = '', imgTestid = 'ask-picture-img', ink: inkProp, initialTool = 'select', ondone, onpicture, pill = 'floating', rootClass = '', surface, url, wholeLabel, words }: Props = $props();
	let loaded = $state<LoadedPicture | null>(null);
	let phase = $state<'loading' | 'ready' | 'refused'>('loading');
	let refusal = $state('');
	let img = $state<HTMLImageElement>();
	let decoded = $state(false);
	/** the marks being made on this picture, and the tool in hand */
	// svelte-ignore state_referenced_locally
	const ink = inkProp ?? new AskInk();
	/** the picture's version the marks were made on (null until it has loaded) */
	let baseline: string | null = null;
	let first = true;
	let note = $state('');
	/** every object address made here, so none is left behind (not reactive: nothing reads it to draw) */
	const made = new Set<string>();

	/** this picture, with a key of its own bytes when its owner gave none */
	const here = $derived<PictureSurface>(loaded ? { ...surface, version: surface.version ?? loaded.version } : surface);
	const key = $derived(askTarget(chatIdOnPage(page.route.id, page.params.id)).key);
	const markers = $derived<StageMarker[]>(
		askStore
			.items(key)
			.flatMap((item, i) => (item.at.box && sameSurface(item, here) ? [{ box: item.at.box, id: item.id, n: i + 1, strokes: item.kind === 'drawing' ? item.strokes : undefined }] : []))
	);
	const ready = $derived(phase === 'ready' && decoded);
	const surfaceKey = $derived(`${surface.from}|${surface.where}|${surface.title}`);

	function release(except: string | null) {
		for (const made1 of [...made]) {
			if (made1 !== except) {
				URL.revokeObjectURL(made1);
				made.delete(made1);
			}
		}
	}

	function refuse(text: string) {
		release(null);
		loaded = null;
		decoded = false;
		refusal = text;
		phase = 'refused';
		ink.tool = initialTool;
		ink.reset();
	}

	// a different picture (another file or page) starts from nothing; the same one reloaded (the hidden browser after a click) keeps its tool and its strokes
	$effect(() => {
		void surfaceKey;
		untrack(() => {
			release(null);
			loaded = null;
			decoded = false;
			phase = 'loading';
			ink.tool = initialTool;
			baseline = null;

			// a holder that keeps the marks across views (the live browser) hands them back on the first view
			// switching to another file or page: marks not added are dropped, with a line (never silently)
			if (!(first && inkProp)) ink.discard();

			first = false;
		});
	});

	// the same address now gives another picture (a page that changed, a rewritten file): the marks were made on the old one, so they go (cards compare the version the same way)
	$effect(() => {
		const version = here.version;

		if (!version) return;

		untrack(() => {
			if (baseline !== null && baseline !== version && ink.has) {
				ink.reset();
				toast.info('The picture changed, so the marks on it were dropped.');
			}

			baseline = version;
		});
	});

	// the picture is opened once for each address; the old one stays on screen until the new one is there (no flash), then its object address is let go
	$effect(() => {
		const wanted = url;
		let live = true;

		// a new picture of the same address, or the same address under a new name, loads again
		void surfaceKey;

		void loadPicture(wanted).then((result) => {
			if (!live) {
				if (result.ok) URL.revokeObjectURL(result.picture.url);

				return;
			}

			if (result.ok) {
				made.add(result.picture.url);
				loaded = result.picture;
				phase = 'ready';
			} else refuse(result.reason === 'failed' ? FAILED_TEXT : PICTURE_REFUSAL_TEXT[result.reason]);
		});

		return () => {
			live = false;
		};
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

	onDestroy(() => {
		release(null);

		// the view goes (another chat, the panel closed): a holder that keeps the marks (the live browser) says so itself
		if (!inkProp) ink.discard();
	});

	/** the new picture is on screen: the old object address can go */
	function shown() {
		// what the browser really made of it is held to the caps too (an SVG's own style or a stylesheet can set a size the header never said)
		if (img && (img.naturalWidth > ASK_PICTURE.MAX_SOURCE_SIDE || img.naturalHeight > ASK_PICTURE.MAX_SOURCE_SIDE || img.naturalWidth * img.naturalHeight > ASK_PICTURE.MAX_SOURCE_PIXELS)) {
			refuse(PICTURE_REFUSAL_TEXT['too-many-pixels']);

			return;
		}

		decoded = true;
		release(loaded?.url ?? null);
	}

	const ask = (): PictureAsk | null => (img ? { animated: loaded?.animated, img, surface: here, words } : null);

	async function addMarks() {
		await ink.guard(async () => {
			const target = ask();
			const marks = ink.marks;

			if (!target || marks.length === 0) return;

			// the marks stay on the page as the card's marker once it is a card; if it was refused they are still here to be added again
			// the popover opens first: the marks go only when the card is really added (Esc keeps them)
			await askAboutMarks({ ...target, onadded: () => ink.reset() }, marks);
		});
	}

	/** Done: marks that were not added are dropped (with an Undo), and the pill goes back to Select */
	function done() {
		// a holder that closes this view (the live browser) drops the marks itself, so its Undo can open the view again
		if (ondone) return ondone();

		ink.dropForDone();
		ink.tool = 'select';
	}

	async function area(box: AskBox) {
		const target = ask();

		if (target) await askAboutArea(target, box);
	}

	function said(text: string) {
		note = text;
		toast.info(text);
	}
</script>

<div class="flex min-h-0 flex-col {rootClass}" data-ask-picture={surface.where || surface.title} data-testid="ask-picture">
	<div class={className}>
		{#if phase === 'loading'}
			<div data-testid="ask-picture-loading"><SkeletonText lineClass="h-[1.1rem]" lines={4} /></div>
		{:else if phase === 'refused'}
			<!-- no picture at all: a refused one is never given to the browser to decode, only the line says why -->
			<p class="mt-2 text-caption text-muted-foreground" data-testid="ask-picture-refused">{refusal}</p>
		{:else if loaded}
			<div class="relative mx-auto max-w-full {fill ? 'w-full' : 'w-fit'}" data-testid="ask-picture-frame">
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
				<img
					bind:this={img}
					{alt}
					class="block h-auto max-w-full {fill ? 'w-full' : ''} {imgClass}"
					data-testid={imgTestid}
					draggable="false"
					onclick={onpicture}
					oncontextmenu={(event) => event.preventDefault()}
					onerror={() => refuse(FAILED_TEXT)}
					onload={shown}
					src={loaded.url}
				/>

				{#if decoded}
					<AskStage hot={askStore.hovered} {ink} label={alt} {markers} mode={ink.tool} onadd={() => void addMarks()} onarea={(box) => void area(box)} onexit={() => (ink.tool = 'select')} onnote={said} onopen={openAskEditor} />
				{/if}
			</div>
		{/if}

		<p aria-live="polite" class="sr-only" role="status">{note}</p>

		{#if phase === 'ready' && pill === 'floating'}
			<AskPill
				{ink}
				ondone={done}
				onadd={() => void addMarks()}
				ontool={(next) => (ink.tool = next)}
				onwhole={() => {
					const target = ask();

					if (target) void ink.guard(() => askAboutPicture(target));
				}}
				{ready}
				{wholeLabel}
			/>
		{/if}
	</div>

	{#if phase === 'ready' && pill === 'strip'}
		<AskPill
			donetestid="ask-browser-done"
			float="strip"
			{ink}
			onadd={() => void addMarks()}
			ondone={done}
			ontool={(next) => (ink.tool = next)}
			onwhole={() => {
				const target = ask();

				if (target) void ink.guard(() => askAboutPicture(target));
			}}
			{ready}
			{wholeLabel}
		/>
	{/if}
</div>
