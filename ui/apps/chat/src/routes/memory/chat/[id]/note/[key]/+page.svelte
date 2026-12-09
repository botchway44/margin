<script lang="ts">
	import MemoryText from '#lib/components/app/memory/MemoryText.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';

	const key = $derived(
		page.params.key === 'progress' || page.params.key === 'notes' || page.params.key === 'notebook'
			? page.params.key
			: 'rules'
	);
</script>

<svelte:head>
	<title>Remembered in a chat - Memory - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.id}/${key}`}
	<MemoryText conv={page.params.id ?? ''} keyName={key} scope="chat" />
{/key}
