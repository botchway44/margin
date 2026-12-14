<script lang="ts">
	/**
	 * A project's Files tab: ONE kind of thing, the files of its chats, newest first. A row is a name over one line of the same shape for every file,
	 * "<kind> · <size> · <chat> · <when>", and a small chip, Attached or Made. At a narrow width the chat name is the part that is cut; the file name may take
	 * two lines. A row opens the chat the file belongs to. Nothing expands inside a row. The attached folders are on the Folders tab, not repeated here.
	 */
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import { RouterService } from '#lib/services/router.service.ts';
	import type { ProjectFiles } from '#lib/services/workspaces.service.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { type FileIconKey, fileKind, fileParts, shownFileName } from '#lib/utils/project-files.ts';
	import FileAudioIcon from 'phosphor-svelte/lib/FileAudioIcon';
	import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon';
	import FileCsvIcon from 'phosphor-svelte/lib/FileCsvIcon';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileImageIcon from 'phosphor-svelte/lib/FileImageIcon';
	import FilePdfIcon from 'phosphor-svelte/lib/FilePdfIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import FileVideoIcon from 'phosphor-svelte/lib/FileVideoIcon';
	import FileXlsIcon from 'phosphor-svelte/lib/FileXlsIcon';

	let { files }: { files: ProjectFiles } = $props();

	const ICONS = { audio: FileAudioIcon, code: FileCodeIcon, csv: FileCsvIcon, file: FileIcon, image: FileImageIcon, pdf: FilePdfIcon, sheet: FileXlsIcon, text: FileTextIcon, video: FileVideoIcon } satisfies Record<FileIconKey, typeof FileIcon>;
</script>

{#if files.total === 0}
	<p class="text-body-sm text-muted-foreground" data-testid="project-no-files">No files in this project yet. Files you attach in its chats, and files Margin makes there, show here.</p>
{:else}
	<div class="flex w-full flex-col" data-testid="project-files">
		{#each files.files as file, index (`${file.chatId}:${file.messageId}:${file.name}:${index}`)}
			{@const parts = fileParts(file)}

			<HomeRow data={{ 'data-chat': file.chatId, 'data-file': file.name, 'data-from': file.host ?? '', 'data-kind': file.kind, 'data-not-opened': file.notOpened ? 'yes' : 'no' }} icon={ICONS[fileKind(file).icon]} onopen={() => goto(RouterService.chat(file.chatId))} status={{ hint: parts.hint, text: parts.origin, tone: 'quiet' }} statusFromMd testid="project-file-row" title={shownFileName(file.name)} wrapTitle>
				{#snippet detail()}
					<span class="flex min-w-0 flex-wrap" data-testid="project-file-line"><span class="shrink-0 whitespace-pre">{parts.lead}</span><span class="min-w-0 truncate" data-testid="project-file-chat">{parts.chat}</span><span class="shrink-0 whitespace-pre">{parts.tail}</span></span>
				{/snippet}
			</HomeRow>
		{/each}
	</div>

	{#if files.more}
		<p class="text-caption text-muted-foreground" data-testid="project-files-more">Showing the newest {files.files.length} of {files.total} files.</p>
	{/if}
{/if}
