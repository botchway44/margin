<script lang="ts">
	import ProjectsList from '#lib/components/app/projects/ProjectsList.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Projects - {APP_NAME}</title>
</svelte:head>

<ProjectsList />
