<script lang="ts">
	import RuntimeSetup from '#lib/components/app/runtime/RuntimeSetup.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Container engine - {APP_NAME}</title>
</svelte:head>

<RuntimeSetup />
