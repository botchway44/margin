<script lang="ts">
	import ProjectOpenFolder from '#lib/components/app/projects/ProjectOpenFolder.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Open a folder as a project - {APP_NAME}</title>
</svelte:head>

<ProjectOpenFolder />
