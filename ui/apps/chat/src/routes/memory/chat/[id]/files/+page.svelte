<script lang="ts">
	import MemoryFiles from '#lib/components/app/memory/MemoryFiles.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Files - Memory - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<MemoryFiles id={page.params.id ?? ''} />
{/key}
