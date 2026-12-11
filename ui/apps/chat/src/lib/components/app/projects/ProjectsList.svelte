<script lang="ts">
	/**
	 * Projects: one row per project (its tile, its name, "4 chats · 2 folders" and at most one status, a problem). A row opens the project's own page.
	 * "New project" asks ONE question, the name. Empty: "No projects yet", and how one is made.
	 */
	import ProjectNameDialog from './ProjectNameDialog.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { syncAfterProjectChange } from '#lib/services/project-sync.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { createProject, listProjects, type ProjectRow } from '#lib/services/workspaces.service.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { agoText, projectLine } from '#lib/utils/project-label.ts';
	import { resolve } from '$app/paths';
	import FolderSimpleIcon from 'phosphor-svelte/lib/FolderSimpleIcon';
	import { onMount } from 'svelte';

	let projects = $state<ProjectRow[] | null>(null);
	let loadError = $state('');
	let naming = $state(false);
	let busy = $state(false);
	let nameError = $state('');

	const gate = createLoadGate(() => ({ count: projects?.length ?? 0, failed: loadError !== '', loaded: projects !== null }));
	const view = $derived(gate.view);

	async function load() {
		try {
			projects = await listProjects();
			loadError = '';
		} catch (error) {
			loadError = describeError(error);
		}
	}

	onMount(() => void load());

	async function create(name: string) {
		busy = true;
		nameError = '';

		try {
			const made = await createProject(name);

			naming = false;
			await syncAfterProjectChange([]);
			await goto(`${resolve(ROUTES.PROJECTS)}/${made.id}`);
		} catch (error) {
			nameError = describeError(error);
		}

		busy = false;
	}
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="projects-page">
	<div class="flex items-center justify-between gap-3">
		<h1 class="font-serif text-display font-normal tracking-tight">Projects</h1>

		<Button class="max-lg:min-h-11" data-testid="projects-new" onclick={() => ((nameError = ''), (naming = true))} size="sm">New project</Button>
	</div>

	{#if view === 'error'}
		<LoadError onretry={() => gate.retry(load)} testid="projects" what="the projects" />
	{:else if view === 'loading'}
		<div aria-busy="true" data-testid="projects-loading"><SkeletonRows count={3} gapClass="gap-0" rowClass="h-[4.25rem] rounded-none border-b border-border" /></div>
	{:else if view === 'empty'}
		<p class="text-body-sm text-muted-foreground" data-testid="projects-empty">No projects yet. Open a chat’s menu and choose “Make this a project”, or start one here.</p>
	{:else}
		<div class="flex w-full flex-col" data-testid="projects-list">
			{#each projects ?? [] as project (project.id)}
				<HomeRow data={{ 'data-project': project.id }} icon={FolderSimpleIcon} onopen={() => goto(`${resolve(ROUTES.PROJECTS)}/${project.id}`)} status={project.problem ? { dot: 'down', text: project.problem, tone: 'bad' } : undefined} subtitle={`${projectLine(project.chats, project.folders)} · ${agoText(project.lastModified)}`} testid="project-row" tile={project.name} title={project.name} />
			{/each}
		</div>
	{/if}
</div>

<ProjectNameDialog busy={busy} confirmText="Create project" description="A project keeps related chats, folders and notes together. You can add chats and folders after." error={nameError} onCancel={() => (naming = false)} onConfirm={create} open={naming} title="Name this project" />
