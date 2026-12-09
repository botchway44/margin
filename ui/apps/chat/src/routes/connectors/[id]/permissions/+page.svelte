<script lang="ts">
	import ConnectorDetail from '#lib/components/app/connectors/ConnectorDetail.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Permissions - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<ConnectorDetail id={page.params.id ?? ''} tab="permissions" />
{/key}
