<script lang="ts">
	/**
	 * N skeleton rows of ONE height, so a list does not jump when the real rows arrive: pass the real row's height class.
	 * Use this for any list that waits on the store (the shared piece; do not hand-roll `{#each [0, 1, 2]}` blocks).
	 */
	import SkeletonBlock from './SkeletonBlock.svelte';

	interface Props {
		/** how many rows */
		count?: number;
		/** the height (and shape) of one row, matching the real row */
		rowClass?: string;
		/** the space between rows, matching the real list */
		gapClass?: string;
		class?: string;
	}

	let { class: className = '', count = 3, gapClass = 'gap-2', rowClass = 'h-11 rounded-lg' }: Props = $props();
</script>

<div class="flex flex-col {gapClass} {className}">
	{#each Array.from({ length: count }, (_, n) => n) as n (n)}
		<SkeletonBlock class="w-full {rowClass}" />
	{/each}
</div>
