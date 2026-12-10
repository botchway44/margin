<script lang="ts">
	import ProjectPage from '#lib/components/app/projects/ProjectPage.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Project - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<ProjectPage id={page.params.id ?? ''} />
{/key}
