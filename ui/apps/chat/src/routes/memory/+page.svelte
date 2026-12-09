<script lang="ts">
	import MemoryList from '#lib/components/app/memory/MemoryList.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Memory - {APP_NAME}</title>
</svelte:head>

<MemoryList />
