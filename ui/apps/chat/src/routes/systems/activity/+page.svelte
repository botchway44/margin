<script lang="ts">
	import ModelActivityPage from '#lib/components/app/systems/ModelActivityPage.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Model activity - {APP_NAME}</title>
</svelte:head>

<ModelActivityPage />
