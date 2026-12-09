<script lang="ts">
	import MemoryChat from '#lib/components/app/memory/MemoryChat.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Chat memory - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<MemoryChat id={page.params.id ?? ''} />
{/key}
