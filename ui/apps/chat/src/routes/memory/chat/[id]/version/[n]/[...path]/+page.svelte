<script lang="ts">
	import MemoryVersion from '#lib/components/app/memory/MemoryVersion.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Version - Memory - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.id}/${page.params.n}/${page.params.path}`}
	<MemoryVersion id={page.params.id ?? ''} n={page.params.n ?? ''} path={page.params.path ?? ''} />
{/key}
