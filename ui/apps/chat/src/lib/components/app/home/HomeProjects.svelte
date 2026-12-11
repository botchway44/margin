<script lang="ts">
	/** Home's Projects fold: up to three projects, newest activity first, each opens its own page. It shows only when there is a project (an empty fold would be a stub). */
	import HomeFold from './HomeFold.svelte';
	import HomeRow from './HomeRow.svelte';
	import { HOME_PROJECTS_COUNT, ROUTES } from '#lib/constants/index.ts';
	import { projectsStore } from '#lib/stores/projects.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { agoText, projectLine } from '#lib/utils/project-label.ts';
	import FolderSimpleIcon from 'phosphor-svelte/lib/FolderSimpleIcon';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	let open = $state(false);

	const shown = $derived(projectsStore.projects.slice(0, HOME_PROJECTS_COUNT));

	onMount(() => void projectsStore.refresh());
</script>

{#if projectsStore.projects.length}
	<HomeFold bind:open count={projectsStore.projects.length} id="projects" link={{ label: 'See all', onclick: () => goto(resolve(ROUTES.PROJECTS)) }} summary={projectsStore.projects.map((p) => p.name).slice(0, 3).join(', ')} title="Projects">
		{#each shown as project (project.id)}
			<HomeRow icon={FolderSimpleIcon} onopen={() => goto(`${resolve(ROUTES.PROJECTS)}/${project.id}`)} status={project.problem ? { dot: 'down', text: project.problem, tone: 'bad' } : undefined} subtitle={`${projectLine(project.chats, project.folders)} · ${agoText(project.lastModified)}`} testid="home-project-row" tile={project.name} title={project.name} />
		{/each}
	</HomeFold>
{/if}
