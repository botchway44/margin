<script lang="ts">
	import ToolDetail from '#lib/components/app/connectors/ToolDetail.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Tool - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.id}/${page.params.name}`}
	<ToolDetail id={page.params.id ?? ''} name={page.params.name ?? ''} />
{/key}
