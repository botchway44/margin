<script lang="ts">
	import MemoryWords from '#lib/components/app/memory/MemoryWords.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Exact words - Memory - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.id}/${page.params.nid}`}
	<MemoryWords id={page.params.id ?? ''} nid={page.params.nid ?? ''} />
{/key}
