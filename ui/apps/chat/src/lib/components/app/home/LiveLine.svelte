<script lang="ts">
	/**
	 * Benji Taylor's Liveline (a React canvas chart) inside Svelte: React draws into this one element and is given
	 * new props whenever ours change. Nothing else of the page is React.
	 */
	import { modalOpen } from '#lib/stores/modal-open.svelte.ts';
	import type { ActivityPoint } from '#lib/stores/model-activity.svelte.ts';
	import { Liveline } from 'liveline';
	import { createElement } from 'react';
	import { createRoot, type Root } from 'react-dom/client';
	import { onDestroy, onMount } from 'svelte';

	interface Props {
		data: ActivityPoint[];
		value: number;
		color?: string;
		window?: number;
		formatValue?: (v: number) => string;
		emptyText?: string;
		paused?: boolean;
		/** more than one line: each with its own colour and label */
		series?: { id: string; label?: string; color: string; data: ActivityPoint[]; value: number }[];
		/** time-range buttons drawn by the chart; `window` is the selected one */
		windows?: { label: string; secs: number }[];
		onWindowChange?: (secs: number) => void;
		/** the page draws the range buttons and the series toggles itself: hide the chart's own toolbar (the one above the canvas) */
		bare?: boolean;
	}

	let { bare = false, color = '#3b6fd8', data, emptyText, formatValue, onWindowChange, paused = false, series, value, window: span = 60, windows }: Props = $props();

	let host: HTMLDivElement;
	let root = $state.raw<Root | null>(null);
	let dark = $state(false);
	let observer: MutationObserver | undefined;
	/** this chart is inside a dialog itself, so a dialog being open does not cover it */
	let inModal = $state(false);
	// A chart UNDER a modal is covered but would still draw every frame (the library's `paused` only freezes the data, its
	// frame loop keeps running), and the window repaints with it. Not rendering it ends the loop; it draws again on close.
	const covered = $derived(modalOpen.open && !inModal);

	onMount(() => {
		inModal = host.closest('[role="dialog"], [role="alertdialog"]') !== null;
		const stopWatching = modalOpen.watch();

		root = createRoot(host);
		dark = document.documentElement.classList.contains('dark');
		observer = new MutationObserver(() => (dark = document.documentElement.classList.contains('dark')));
		observer.observe(document.documentElement, { attributeFilter: ['class'], attributes: true });

		return stopWatching;
	});

	$effect(() => {
		if (covered) {
			root?.render(null);

			return;
		}

		root?.render(
			createElement(Liveline, {
				badge: !series, // with several lines the legend names them; end labels would sit on top of each other
				badgeVariant: 'minimal',
				color,
				data: $state.snapshot(data),
				emptyText,
				fill: true,
				formatValue,
				grid: false,
				onWindowChange,
				paused,
				pulse: true,
				scrub: true,
				series: series ? $state.snapshot(series) : undefined,
				theme: dark ? 'dark' : 'light',
				value,
				window: span,
				windows,
				windowStyle: 'rounded'
			})
		);
	});

	onDestroy(() => {
		observer?.disconnect();
		root?.unmount();
	});
</script>

<!-- clip: the chart draws its legend as one unwrappable row, which on a narrow column would widen the whole page -->
<div bind:this={host} class="size-full min-w-0 overflow-hidden {bare ? '[&>div>div:first-child]:hidden' : ''}"></div>
