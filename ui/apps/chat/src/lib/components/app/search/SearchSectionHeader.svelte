<script lang="ts">
	/** A results section's title, with the spinner while its search is on its way. Dialog and phone page alike. */
	import { ICON_CLASS_XS } from '#lib/constants/index.ts';
	import { Loader2 } from '@lucide/svelte';

	interface Props {
		loading?: boolean;
		title: string;
	}

	let { loading = false, title }: Props = $props();
</script>

<p class="flex items-center gap-1.5 px-2.5 pt-1 pb-1.5 text-label-sm text-muted-foreground" data-testid="search-section-title">
	{title}

	{#if loading}
		<Loader2 aria-label="Searching" class="{ICON_CLASS_XS} animate-spin" />
	{/if}
</p>
