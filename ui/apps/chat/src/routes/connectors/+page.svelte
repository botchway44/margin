<script lang="ts">
	import ConnectorsList from '#lib/components/app/connectors/ConnectorsList.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Connectors - {APP_NAME}</title>
</svelte:head>

<ConnectorsList />
