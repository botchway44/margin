<script lang="ts">
	/** The one line that says Show in Finder failed ("That file is not there any more."). Nothing is drawn when it worked. */
	import { revealNotice } from '#lib/utils/reveal-notice.svelte.ts';
</script>

{#if revealNotice.message}
	<p class="px-2 pb-1 text-caption text-muted-foreground" data-testid="reveal-notice" role="status">
		{revealNotice.message}
	</p>
{/if}
