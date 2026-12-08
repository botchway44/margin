<script lang="ts">
	import SystemsPage from '#lib/components/app/systems/SystemsPage.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Systems - {APP_NAME}</title>
</svelte:head>

<SystemsPage />
