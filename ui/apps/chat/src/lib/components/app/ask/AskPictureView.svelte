<script lang="ts">
	/**
	 * A picture in the side panel where the person can ask about all of it, an area of it, or a drawing on it (docs/plans/select-and-ask.md 3.6, 3.7). One
	 * component for an image file, a hidden browser's picture and a chat image opened in the panel. The picture is fetched ONCE and looked at before it is
	 * decoded (utils/picture/load.ts: too big, too many pixels, or not a picture is refused with a line); what is cut is cut from that same picture at its
	 * own resolution. A picture that is refused is still shown as it was before, with the tools off and one line saying why.
	 */
	import AskPictureTools, { type PictureTool } from '#lib/components/app/ask/AskPictureTools.svelte';
	import AskStage, { type StageMarker } from '#lib/components/app/ask/AskStage.svelte';
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
	import { askAboutArea, askAboutDrawing, askAboutPicture } from '#lib/services/ask-picture.service.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import type { AskBox, AskStroke } from '#lib/types/index.ts';
	import { type PictureSurface,sameSurface } from '#lib/utils/ask/picture-item.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { PICTURE_REFUSAL_TEXT } from '#lib/utils/picture/image-header.ts';
	import { type LoadedPicture,loadPicture } from '#lib/utils/picture/load.ts';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';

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
	}

	let { alt, class: className = 'p-3', fill = false, imgClass = '', imgTestid = 'ask-picture-img', onpicture, surface, url }: Props = $props();
	let loaded = $state<LoadedPicture | null>(null);
	let phase = $state<'loading' | 'ready' | 'refused'>('loading');
	let refusal = $state('');
	let img = $state<HTMLImageElement>();
	let decoded = $state(false);
	let tool = $state<PictureTool>('select');
	let strokes = $state<AskStroke[]>([]);
	let note = $state('');

	const key = $derived(askTarget(chatIdOnPage(page.route.id, page.params.id)).key);
	const markers = $derived<StageMarker[]>(
		askStore
			.items(key)
			.flatMap((item, i) => (item.at.box && sameSurface(item, surface) ? [{ box: item.at.box, id: item.id, n: i + 1, strokes: item.kind === 'drawing' ? item.strokes : undefined }] : []))
	);
	const ready = $derived(phase === 'ready' && decoded);

	// the picture is opened once for this address; a new address starts again, and the old object address is let go
	$effect(() => {
		const wanted = url;

		let mine: LoadedPicture | null = null;
		let live = true;

		loaded = null;
		decoded = false;
		phase = 'loading';
		tool = 'select';
		strokes = [];

		void loadPicture(wanted).then((result) => {
			if (!live) {
				if (result.ok) URL.revokeObjectURL(result.picture.url);

				return;
			}

			if (result.ok) {
				mine = result.picture;
				loaded = result.picture;
				phase = 'ready';
			} else {
				refusal = result.reason === 'failed' ? 'This picture could not be read.' : PICTURE_REFUSAL_TEXT[result.reason];
				phase = 'refused';
			}
		});

		return () => {
			live = false;

			if (mine) URL.revokeObjectURL(mine.url);
		};
	});

	const ask = () => (img ? { animated: loaded?.animated, img, surface } : null);

	function settle(next: PictureTool) {
		// switching away from Draw adds what was drawn (the plan: a drawing ends with Add drawing, Enter or switching tool)
		if (tool === 'draw' && next !== 'draw' && strokes.length > 0) void addDrawing();

		tool = next;
	}

	async function addDrawing() {
		const target = ask();
		const drawn = strokes;

		if (!target || drawn.length === 0) return;

		strokes = [];

		// the strokes stay on the page as the drawing's marker once it is a card; if it was refused they are back to be added again
		if (!(await askAboutDrawing(target, drawn))) strokes = drawn;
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

<div class="flex min-h-0 flex-col" data-ask-picture={surface.where || surface.title} data-testid="ask-picture">
	{#if phase !== 'refused'}
		<AskPictureTools
			drawn={strokes.length}
			onadd={() => void addDrawing()}
			oncancel={() => (strokes = [])}
			ontool={settle}
			onundo={() => (strokes = strokes.slice(0, -1))}
			onwhole={() => {
				const target = ask();

				if (target) void askAboutPicture(target);
			}}
			{ready}
			{tool}
		/>
	{/if}

	<div class={className}>
		{#if phase === 'loading'}
			<SkeletonText lineClass="h-[1.1rem]" lines={4} />
		{:else if phase === 'refused'}
			<!-- shown as before (the browser decides what to do with it), but nothing can be selected from it -->
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
			<img {alt} class="mx-auto block max-w-full {fill ? 'w-full' : ''} {imgClass}" data-testid={imgTestid} onclick={onpicture} src={url} />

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
					onload={() => (decoded = true)}
					src={loaded.url}
				/>

				{#if decoded}
					<AskStage bind:strokes hot={askStore.hovered} label={alt} {markers} mode={tool} onadd={() => void addDrawing()} onarea={(box) => void area(box)} onnote={said} onopen={(id) => (askStore.opened = id)} />
				{/if}
			</div>
		{/if}

		<p aria-live="polite" class="sr-only" role="status">{note}</p>
	</div>
</div>
