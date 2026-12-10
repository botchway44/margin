<script lang="ts">
	import MemoryFile from '#lib/components/app/memory/MemoryFile.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>File - Memory - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.id}/${page.params.path}`}
	<MemoryFile id={page.params.id ?? ''} path={page.params.path ?? ''} />
{/key}
