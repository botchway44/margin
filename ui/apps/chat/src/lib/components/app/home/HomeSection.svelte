<script lang="ts">
	/** A top-level section of Home: a small calm title, an optional link to its own page, then its content. */
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		link?: { label: string; onclick: () => void };
		testid?: string;
		children: Snippet;
	}

	let { children, link, testid, title }: Props = $props();
</script>

<section class="min-w-0" data-testid={testid}>
	<div class="mb-4 flex items-center justify-between gap-3">
		<h2 class="text-body font-medium text-muted-foreground">{title}</h2>

		{#if link}<button class="rounded-md px-1 text-body-sm text-muted-foreground hover:text-foreground" onclick={link.onclick} type="button">{link.label}</button>{/if}
	</div>

	{@render children()}
</section>
