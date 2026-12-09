<script lang="ts">
	import MemoryText from '#lib/components/app/memory/MemoryText.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';

	// only your own notes have a page here; any other word in the address shows the first one
	const key = $derived(
		page.params.key === 'progress' || page.params.key === 'notes' ? page.params.key : 'rules'
	);
</script>

<svelte:head>
	<title>Your notes - Memory - {APP_NAME}</title>
</svelte:head>

{#key key}
	<MemoryText keyName={key} scope="me" />
{/key}
