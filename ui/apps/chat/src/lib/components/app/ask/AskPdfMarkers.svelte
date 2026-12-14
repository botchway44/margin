<script lang="ts">
	/**
	 * The numbers of the selected things on one PDF page (docs/plans/select-and-ask.md 3.4, 3.7). Areas, drawings and whole pages are outlined where they are,
	 * in FRACTIONS of the page, so zoom and resize never move them. Words are tinted (the CSS Custom Highlight API: no change to the text) and a numbered badge
	 * sits at the end of them, put back from the character offsets of the page's text layer each time the page is drawn; a marker whose words are no longer
	 * at its offsets is hidden and the card stays. A marker shows only on its own page. Accent colour, never red; a number AND a shape, not colour alone.
	 * Pressing a number opens its card's comment; hovering a card lights its marker.
	 */
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import type { AskItem } from '#lib/types/index.ts';
	import { rangeAtOffsets } from '#lib/utils/ask/offset-range.ts';
	import { stripInvisible } from '#lib/utils/pins-block.ts';
	import { onDestroy } from 'svelte';

	interface Props {
		/** this PDF's things on this page, with their number in the whole list */
		marks: { item: AskItem; n: number }[];
		/** the page's own div (the markers are fractions of it) */
		host: HTMLElement | undefined;
		textLayer: HTMLElement | undefined;
		/** goes up each time the text layer was drawn again */
		drawn: number;
	}

	let { drawn, host, marks, textLayer }: Props = $props();

	interface Badge {
		id: string;
		n: number;
		left: number;
		top: number;
	}

	let badges = $state<Badge[]>([]);
	const highlights = typeof CSS !== 'undefined' && 'highlights' in CSS;
	const areas = $derived(marks.filter(({ item }) => item.at.box && item.kind !== 'words'));
	const words = $derived(marks.filter(({ item }) => item.kind === 'words'));

	/** True while the words are still where they were selected. */
	function still(item: AskItem, text: string): boolean {
		const { end, start } = item.at;

		if (start === undefined || end === undefined || !item.quote) return false;

		const now = stripInvisible(text.slice(start, end)).trim();

		return item.cut ? now.startsWith(item.quote) : now === item.quote;
	}

	$effect(() => {
		void drawn;
		void askStore.hovered;

		const layer = textLayer;
		const page = host?.getBoundingClientRect();
		const all: Range[] = [];
		const hot: Range[] = [];
		const next: Badge[] = [];

		if (layer && page && page.width > 0 && page.height > 0) {
			const text = layer.textContent ?? '';

			for (const { item, n } of words) {
				if (!still(item, text)) continue;

				const range = rangeAtOffsets(layer, item.at.start ?? 0, item.at.end ?? 0);

				if (!range) continue;

				(askStore.hovered === item.id ? hot : all).push(range);

				const rects = range.getClientRects();
				const last = rects[rects.length - 1] ?? range.getBoundingClientRect();

				next.push({ id: item.id, left: ((last.right - page.left) / page.width) * 100, n, top: ((last.top - page.top) / page.height) * 100 });
			}
		}

		badges = next;

		if (!highlights) return;

		CSS.highlights.set('ask-pdf-mark', new Highlight(...all));
		CSS.highlights.set('ask-pdf-mark-hot', new Highlight(...hot));
	});

	onDestroy(() => {
		if (!highlights) return;

		CSS.highlights.delete('ask-pdf-mark');
		CSS.highlights.delete('ask-pdf-mark-hot');
	});

	const open = (id: string) => (askStore.opened = id);
</script>

<div class="pointer-events-none absolute inset-0 z-[5]" data-testid="ask-pdf-markers">
	{#each areas as { item, n } (item.id)}
		{@const box = item.at.box!}

		<div
			class="absolute rounded-sm border-2 {askStore.hovered === item.id ? 'border-primary bg-primary/15' : 'border-primary/70 bg-primary/5'}"
			data-box="{box.x.toFixed(4)},{box.y.toFixed(4)},{box.w.toFixed(4)},{box.h.toFixed(4)}"
			data-kind={item.kind}
			data-n={n}
			data-testid="ask-pdf-outline"
			style="left:{box.x * 100}%;top:{box.y * 100}%;width:{box.w * 100}%;height:{box.h * 100}%"
		>
			<button
				aria-label="Selected thing {n}, {item.kind === 'page' ? 'this page' : item.kind === 'drawing' ? 'a drawing' : 'an area'}. Open its comment."
				class="pointer-events-auto absolute -left-0.5 -top-0.5 flex h-5 min-w-5 -translate-y-1/2 items-center justify-center rounded-full bg-primary px-1 text-[0.7rem] font-semibold text-primary-foreground before:absolute before:-inset-3 before:content-['']"
				data-testid="ask-pdf-badge"
				onclick={() => open(item.id)}
				type="button"
			>
				{n}
			</button>
		</div>
	{/each}

	{#each badges as b (b.id)}
		<button
			aria-label="Selected thing {b.n}, selected words. Open its comment."
			class="pointer-events-auto absolute flex h-5 min-w-5 -translate-y-1/2 items-center justify-center rounded-full bg-primary px-1 text-[0.7rem] font-semibold text-primary-foreground before:absolute before:-inset-3 before:content-['']"
			data-fx={(b.left / 100).toFixed(4)}
			data-fy={(b.top / 100).toFixed(4)}
			data-n={b.n}
			data-testid="ask-pdf-word-badge"
			onclick={() => open(b.id)}
			style="left:min(calc({b.left}% + 2px), calc(100% - 1.5rem));top:{b.top}%"
			type="button"
		>
			{b.n}
		</button>
	{/each}
</div>

<style>
	:global(::highlight(ask-pdf-mark)) {
		background: color-mix(in oklab, var(--color-primary) 22%, transparent);
	}

	:global(::highlight(ask-pdf-mark-hot)) {
		background: color-mix(in oklab, var(--color-primary) 45%, transparent);
	}
</style>
