<script lang="ts">
	import ModelsList from '#lib/components/app/models/installed/ModelsList.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Models - {APP_NAME}</title>
</svelte:head>

<ModelsList />
