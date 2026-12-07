<script lang="ts">
	import ScheduledJobDetail from '#lib/components/app/scheduled/ScheduledJobDetail.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Scheduled task - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<ScheduledJobDetail id={page.params.id ?? ''} />
{/key}
