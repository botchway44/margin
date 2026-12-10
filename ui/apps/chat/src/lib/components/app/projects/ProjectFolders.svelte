<script lang="ts">
	/**
	 * A project's folders, one row each: its name, the path and the level it is at in words ("Asks each time" or "Always allowed"). Attaching a folder and
	 * changing a level come in the next slice (W4b); until then this list only shows what is attached.
	 */
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import type { ProjectFolder } from '#lib/services/workspaces.service.ts';
	import { accessWords } from '#lib/utils/project-label.ts';
	import FolderSimpleIcon from 'phosphor-svelte/lib/FolderSimpleIcon';

	let { folders }: { folders: ProjectFolder[] } = $props();
</script>

{#if folders.length === 0}
	<p class="text-body-sm text-muted-foreground" data-testid="project-no-folders">No folders attached to this project.</p>
{:else}
	<div class="flex w-full flex-col" data-testid="project-folders">
		{#each folders as folder (folder.path)}
			<HomeRow data={{ 'data-path': folder.path }} icon={FolderSimpleIcon} status={folder.status === 'ok' ? { text: accessWords(folder.access) } : { dot: 'down', text: 'Folder missing', tone: 'bad' }} subtitle={folder.path} testid="project-folder-row" title={folder.label} />
		{/each}
	</div>
{/if}
