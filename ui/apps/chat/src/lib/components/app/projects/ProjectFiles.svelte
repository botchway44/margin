<script lang="ts">
	/**
	 * A project's Files tab: ONE kind of thing, the files of its chats, newest first. A row is a name over one short line (kind, size, chat, when);
	 * it opens the chat the file belongs to. Nothing expands inside a row. The project's attached folders are on the Folders tab, not repeated here.
	 */
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import type { ProjectFiles } from '#lib/services/workspaces.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { fileLine, shownFileName } from '#lib/utils/project-files.ts';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileImageIcon from 'phosphor-svelte/lib/FileImageIcon';
	import FilePdfIcon from 'phosphor-svelte/lib/FilePdfIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';

	let { files }: { files: ProjectFiles } = $props();

	function iconOf(type: string) {
		if (type === 'IMAGE') return FileImageIcon;

		if (type === 'PDF') return FilePdfIcon;

		return type === 'TEXT' || type === 'context' ? FileTextIcon : FileIcon;
	}
</script>

{#if files.total === 0}
	<p class="text-body-sm text-muted-foreground" data-testid="project-no-files">No files in this project yet. Files you attach in its chats, and files Margin makes there, show here.</p>
{:else}
	<div class="flex w-full flex-col" data-testid="project-files">
		{#each files.files as file, index (`${file.chatId}:${file.messageId}:${file.name}:${index}`)}
			<HomeRow data={{ 'data-chat': file.chatId, 'data-file': file.name }} icon={iconOf(file.type)} onopen={() => goto(RouterService.chat(file.chatId))} subtitle={fileLine(file)} testid="project-file-row" title={shownFileName(file.name)} />
		{/each}
	</div>

	{#if files.more}
		<p class="text-caption text-muted-foreground" data-testid="project-files-more">Showing the newest {files.files.length} of {files.total} files.</p>
	{/if}
{/if}
