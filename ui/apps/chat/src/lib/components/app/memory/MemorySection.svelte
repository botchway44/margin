<script lang="ts">
	/** A titled group of rows on a Memory page: a small heading, then the rows. The heading says what the rows are, the rows say the rest. */
	import type { Snippet } from 'svelte';

	let { children, testid, title }: { children: Snippet; testid: string; title: string } = $props();
</script>

<section class="flex flex-col gap-1" data-testid={testid}>
	<h2 class="text-label font-medium text-muted-foreground">{title}</h2>

	<div class="flex flex-col">{@render children()}</div>
</section>
