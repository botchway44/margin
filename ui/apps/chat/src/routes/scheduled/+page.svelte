<script lang="ts">
	import ScheduledList from '#lib/components/app/scheduled/ScheduledList.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Scheduled tasks - {APP_NAME}</title>
</svelte:head>

<ScheduledList />
