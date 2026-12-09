<script lang="ts">
	/** Lines of text as skeletons (the last one shorter), one line height each, for a paragraph, a log or a file that is on its way. */
	import SkeletonBlock from './SkeletonBlock.svelte';

	interface Props {
		lines?: number;
		/** the height of one line, matching the real text */
		lineClass?: string;
		class?: string;
	}

	let { class: className = '', lineClass = 'h-4', lines = 3 }: Props = $props();
</script>

<div class="flex flex-col gap-2 {className}">
	{#each Array.from({ length: lines }, (_, n) => n) as n (n)}
		<SkeletonBlock class="{n === lines - 1 && lines > 1 ? 'w-2/3' : 'w-full'} {lineClass}" />
	{/each}
</div>
