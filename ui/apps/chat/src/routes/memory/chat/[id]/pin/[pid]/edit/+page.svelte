<script lang="ts">
	import MemoryPinEdit from '#lib/components/app/memory/MemoryPinEdit.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Edit a pin - Memory - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.id}/${page.params.pid}`}
	<MemoryPinEdit id={page.params.id ?? ''} pid={page.params.pid ?? ''} />
{/key}
