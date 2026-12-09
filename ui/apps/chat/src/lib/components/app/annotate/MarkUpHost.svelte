<script lang="ts">
	/** Mounted once in the layout: shows the Mark up layer when a surface has been opened (stores/annotate.svelte.ts). */
	import MarkUp from '#lib/components/app/annotate/MarkUp.svelte';
	import { annotateStore } from '#lib/stores/annotate.svelte.ts';
</script>

{#if annotateStore.surface}
	{#key annotateStore.surface.key}
		<MarkUp surface={annotateStore.surface} />
	{/key}
{/if}
