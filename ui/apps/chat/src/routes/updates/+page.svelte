<script lang="ts">
	import UpdatesList from '#lib/components/app/updates/UpdatesList.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Updates - {APP_NAME}</title>
</svelte:head>

<UpdatesList />
