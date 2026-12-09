<script lang="ts">
	import MemoryPin from '#lib/components/app/memory/MemoryPin.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Pin - Memory - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.id}/${page.params.pid}`}
	<MemoryPin id={page.params.id ?? ''} pid={page.params.pid ?? ''} />
{/key}
