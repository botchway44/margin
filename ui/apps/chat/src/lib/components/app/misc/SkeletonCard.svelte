<script lang="ts">
	/** A card as a skeleton: a title line, a smaller line and a body block, inside the card's own box (pass its height and radius). */
	import SkeletonBlock from './SkeletonBlock.svelte';

	interface Props {
		/** the card's box: its height and radius, matching the real card */
		class?: string;
		/** a block under the two lines (a preview) */
		body?: boolean;
	}

	let { body = true, class: className = 'h-40 rounded-2xl' }: Props = $props();
</script>

<div class="flex flex-col gap-3 overflow-hidden bg-muted/40 p-4 {className}" data-testid="skeleton-card">
	<SkeletonBlock class="h-5 w-2/3" />

	<SkeletonBlock class="h-4 w-1/3" />

	{#if body}<SkeletonBlock class="min-h-0 w-full flex-1" />{/if}
</div>
