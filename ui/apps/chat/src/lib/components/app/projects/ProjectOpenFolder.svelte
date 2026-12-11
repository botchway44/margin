<script lang="ts">
	/**
	 * "Open a folder as a project" (File menu): the folder is already chosen, and the ONE question is where it goes. The first row is a new project named after
	 * the folder; the rest are your projects. Choosing a row attaches the folder there at "asks each time" (it gives no access by itself) and opens that project.
	 */
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { attachFolder, createProject, deleteProject, listProjects, type ProjectRow, projectsWithFolder } from '#lib/services/workspaces.service.ts';
	import { projectsStore } from '#lib/stores/projects.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { folderLabelOf, projectLine } from '#lib/utils/project-label.ts';
	import { resolve } from '$app/paths';
	import FolderSimpleIcon from 'phosphor-svelte/lib/FolderSimpleIcon';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import { onMount } from 'svelte';

	/** the folder the File menu chose: only a full path counts (the store checks the rest) */
	const folder = typeof location === 'undefined' ? '' : (new URLSearchParams(location.hash.split('?')[1] ?? '').get('folder') ?? '');
	const valid = folder.startsWith('/');
	const label = folderLabelOf(folder);

	let projects = $state<ProjectRow[] | null>(null);
	let already = $state<string[]>([]);
	let busy = $state(false);
	let error = $state('');

	onMount(async () => {
		if (!valid) return;

		try {
			projects = await listProjects();
			already = (await projectsWithFolder(folder, '')).map((project) => project.name);
		} catch (failure) {
			error = describeError(failure);
			projects = [];
		}
	});

	/** `to` is a project's id, or null for a new project named after the folder */
	async function choose(to: string | null) {
		busy = true;
		error = '';

		try {
			const made = to === null ? (await createProject(label)).id : null;
			const id = to ?? made ?? '';

			try {
				await attachFolder(id, folder, 'ask');
			} catch (failure) {
				if (made) {
					try {
						await deleteProject(made); // a project made just now for this folder is not left empty when the folder is refused
					} catch (cleanup) {
						throw new Error(`${describeError(failure)} The empty project “${label}” could not be removed either (${describeError(cleanup)}). Delete it from Projects.`);
					}
				}

				throw failure;
			}

			await projectsStore.refresh();
			await goto(`${resolve(ROUTES.PROJECTS)}/${id}`);
		} catch (failure) {
			error = describeError(failure);
		}

		busy = false;
	}
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="project-open-page">
	{#if !valid}
		<p class="text-body-sm text-muted-foreground" data-testid="project-open-none">No folder was chosen. Use File, then Open a Folder as a Project.</p>
	{:else}
		<div>
			<h1 class="font-serif text-display font-normal tracking-tight break-words" data-testid="project-open-title">Where should “{label}” go?</h1>

			<p class="text-body-sm text-muted-foreground break-all">{folder}{already.length ? ` · Also attached to ${already.join(', ')}` : ''}</p>
		</div>

		{#if error}<p class="text-body-sm text-destructive" data-testid="project-open-error" role="alert">{error}</p>{/if}

		{#if projects === null}
			<div aria-busy="true"><SkeletonRows count={3} gapClass="gap-0" rowClass="h-[4.25rem] rounded-none border-b border-border" /></div>
		{:else}
			<div class="flex w-full flex-col" data-testid="project-open-choices">
				<HomeRow icon={PlusIcon} onopen={() => !busy && choose(null)} subtitle="Attach it there. It asks before it reads or changes anything." testid="project-open-new" title={`A new project named “${label}”`} />

				{#each projects as project (project.id)}
					<HomeRow data={{ 'data-project': project.id }} icon={FolderSimpleIcon} onopen={() => !busy && choose(project.id)} subtitle={projectLine(project.chats, project.folders)} testid="project-open-existing" tile={project.name} title={project.name} />
				{/each}
			</div>
		{/if}
	{/if}
</div>
