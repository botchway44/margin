<script lang="ts">
	/**
	 * Benji Taylor's Liveline (a React canvas chart) inside Svelte: React draws into this one element and is given
	 * new props whenever ours change. Nothing else of the page is React.
	 */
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
	}

	let { color = '#3b6fd8', data, emptyText, formatValue, paused = false, value, window: span = 60 }: Props = $props();

	let host: HTMLDivElement;
	let root = $state.raw<Root | null>(null);
	let dark = $state(false);
	let observer: MutationObserver | undefined;

	onMount(() => {
		root = createRoot(host);
		dark = document.documentElement.classList.contains('dark');
		observer = new MutationObserver(() => (dark = document.documentElement.classList.contains('dark')));
		observer.observe(document.documentElement, { attributeFilter: ['class'], attributes: true });
	});

	$effect(() => {
		root?.render(
			createElement(Liveline, {
				badge: true,
				badgeVariant: 'minimal',
				color,
				data: $state.snapshot(data),
				emptyText,
				fill: true,
				formatValue,
				grid: false,
				paused,
				pulse: true,
				scrub: true,
				theme: dark ? 'dark' : 'light',
				value,
				window: span
			})
		);
	});

	onDestroy(() => {
		observer?.disconnect();
		root?.unmount();
	});
</script>

<div bind:this={host} class="size-full"></div>
