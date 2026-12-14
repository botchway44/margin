<script lang="ts">
	import ModelDetail from '#lib/components/app/models/installed/ModelDetail.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Model - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<ModelDetail id={page.params.id ?? ''} />
{/key}
