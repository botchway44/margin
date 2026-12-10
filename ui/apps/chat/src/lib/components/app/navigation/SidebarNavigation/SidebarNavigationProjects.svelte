<script lang="ts">
	/**
	 * The sidebar's Projects section, above the chats: up to five PINNED projects (the newest activity first), each a tile and a name that open the project's page, then
	 * "All projects". It shows only when a project is pinned (from its page's menu; an empty section would be a stub), so the Projects page stays the one place that lists them all; the Projects row at the top of the sidebar is the way in.
	 */
	import ProjectTile from '#lib/components/app/projects/ProjectTile.svelte';
	import { ROUTES, SIDEBAR_PROJECTS_COUNT } from '#lib/constants/index.ts';
	import { projectsStore } from '#lib/stores/projects.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	interface Props {
		class?: string;
		/** Follows a route item, so a phone can open its page behind the sidebar and then close it. */
		onNavigate?: (go: () => Promise<unknown>) => void;
	}

	let { class: className = '', onNavigate }: Props = $props();

	const shown = $derived(projectsStore.pinned.slice(0, SIDEBAR_PROJECTS_COUNT));
	const row =
		'flex min-h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-body-sm transition-colors hover:bg-foreground/10 hover:text-foreground max-md:min-h-12 max-md:rounded-2xl max-md:px-3.5 max-md:text-body md:min-h-8 md:py-1';

	function open(url: string) {
		const go = () => goto(url);

		if (onNavigate) onNavigate(go);
		else void go();
	}
</script>

{#if shown.length}
	<nav aria-label="Projects" class="flex shrink-0 flex-col gap-0.5 pb-2 {className}" data-testid="sidebar-projects">
		<p class="flex h-8 items-center px-2 text-body-sm font-semibold text-foreground max-md:h-9 max-md:px-3.5 max-md:text-body max-md:font-medium max-md:text-muted-foreground">Projects</p>

		{#each shown as project (project.id)}
			{@const url = `${resolve(ROUTES.PROJECTS)}/${project.id}`}

			<a class="{row} {page.params.id === project.id && page.route.id === ROUTES.PROJECT ? 'selected-row-surface text-accent-foreground' : ''}" data-project={project.id} data-testid="sidebar-project" href={url} onclick={(event) => { event.preventDefault(); open(url); }}>
				<ProjectTile name={project.name} size="sm" />

				<span class="min-w-0 truncate">{project.name}</span>
			</a>
		{/each}

		<a class="{row} text-muted-foreground" data-testid="sidebar-projects-all" href={resolve(ROUTES.PROJECTS)} onclick={(event) => { event.preventDefault(); open(resolve(ROUTES.PROJECTS)); }}>All projects</a>
	</nav>
{/if}
