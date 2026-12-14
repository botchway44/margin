<script lang="ts">
	/**
	 * The marks of selected WORDS on a text, Word or PDF surface: measures each stored selection (put back from its character offsets by the surface, never
	 * from the live selection) into one box per visual line and hands them to the ONE look, AskMarks. Boxes are in the frame's own coordinates, so they scroll
	 * and zoom with it; they are measured again when the frame is resized, when the surface draws again (`drawn`), and when a card is hovered. Never on scroll.
	 */
	import AskMarks, { type AskMark } from '#lib/components/app/ask/AskMarks.svelte';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import type { AskItem } from '#lib/types/index.ts';
	import { mergeLineRects, textRects } from '#lib/utils/ask/line-rects.ts';

	interface Props {
		/** the `relative` element that holds the part and this (never the part itself) */
		frame: HTMLElement | undefined;
		/** the things to mark, with their number in the whole list */
		items: { item: AskItem; n: number }[];
		/** where the item's words are now; null hides its mark (the card stays) */
		rangeFor: (item: AskItem) => Range | null;
		/** goes up each time the surface was drawn again */
		drawn?: number;
		quiet?: boolean;
		/** the measured marks, for a surface whose other marks (areas) are drawn in the same AskMarks so their bubbles never overlap */
		marks?: AskMark[];
		/** false: only measure (`marks`), draw nothing */
		show?: boolean;
	}

	let { drawn = 0, frame, items, marks = $bindable([]), quiet = false, rangeFor, show = true }: Props = $props();
	let size = $state(0);

	$effect(() => {
		if (!frame) return;

		const watch = new ResizeObserver(() => (size = frame.clientWidth * 10000 + frame.clientHeight));

		watch.observe(frame);

		return () => watch.disconnect();
	});

	$effect(() => {
		void drawn;
		void size;

		const hovered = askStore.hovered;
		const host = frame;

		if (!host) {
			marks = [];

			return;
		}

		const origin = host.getBoundingClientRect();
		const next: AskMark[] = [];

		for (const { item, n } of items) {
			const range = rangeFor(item);

			if (!range) continue;

			const rects = mergeLineRects(textRects(range), origin);

			if (rects.length > 0) next.push({ hot: hovered === item.id, id: item.id, n, rects });
		}

		marks = next;
	});
</script>

{#if show}
	<AskMarks {marks} {quiet} />
{/if}
