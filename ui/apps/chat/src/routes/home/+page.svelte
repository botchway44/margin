<script lang="ts">
	import HomeOverview from '#lib/components/app/home/HomeOverview.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Home - {APP_NAME}</title>
</svelte:head>

<HomeOverview />
