<script lang="ts">
	import TaskDetail from '#lib/components/app/tasks/TaskDetail.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Task - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<TaskDetail id={page.params.id ?? ''} />
{/key}
