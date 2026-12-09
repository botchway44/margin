<script lang="ts">
	import MemoryOlderPins from '#lib/components/app/memory/MemoryOlderPins.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Older pins - Memory - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<MemoryOlderPins id={page.params.id ?? ''} />
{/key}
