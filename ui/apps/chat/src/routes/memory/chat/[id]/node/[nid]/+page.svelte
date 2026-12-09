<script lang="ts">
	import MemoryPart from '#lib/components/app/memory/MemoryPart.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Stored part - Memory - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.id}/${page.params.nid}`}
	<MemoryPart id={page.params.id ?? ''} nid={page.params.nid ?? ''} />
{/key}
