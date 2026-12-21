<script lang="ts">
	/**
	 * One file the person dropped or attached into this chat, on the Files "This chat" list: its icon, name, size, and where it came from (the folder it was in and its `~/...` path), or the plain words
	 * "Path not recorded" (a browser gives the page no path, and a file dropped before this was kept has none; a path is never guessed). Picking the row opens the file in the panel's own viewers,
	 * read from the message it is in (the path shown is text only: nothing opens a file by it).
	 */
	import { LIST_ROW_CLASS } from '#lib/constants/css-classes.constants.ts';
	import {
		type ChatAttachment,
		dropRow,
		whereText
	} from '#lib/services/chat-attachments.service.ts';
	import { fileItem } from '#lib/stores/panel-tabs.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { displayName } from '#lib/utils/files-path.ts';
	import { age } from '#lib/utils/panel-home.svelte.ts';
	import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
	import TableIcon from 'phosphor-svelte/lib/TableIcon';

	let {
		chat,
		file,
		tabindex = 0
	}: { chat: string; file: ChatAttachment; tabindex?: number } = $props();

	const icons = {
		code: FileCodeIcon,
		data: TableIcon,
		document: FileTextIcon,
		image: ImageIcon,
		other: FileIcon,
		web: GlobeIcon
	};
	const row = $derived(dropRow(chat, file));
	const Icon = $derived(icons[row.kind]);
	const where = $derived(
		file.origin !== null && file.folder !== null
			? `${file.folder} · ${whereText(file)}`
			: whereText(file)
	);

	function size(bytes: number): string {
		return bytes < 1024
			? `${bytes} B`
			: bytes < 1048576
				? `${Math.round(bytes / 1024)} KB`
				: `${(bytes / 1048576).toFixed(1)} MB`;
	}
</script>

<button
	class="flex w-full min-w-0 items-center gap-2.5 text-left {LIST_ROW_CLASS}"
	data-rel={row.path}
	data-testid="files-drop"
	onclick={() => sidePanel.openTab(fileItem(row.path))}
	{tabindex}
	type="button"
>
	<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"
		><Icon size={16} /></span
	>

	<span class="min-w-0 flex-1">
		<span class="block truncate text-body-sm [unicode-bidi:isolate]" dir="auto" title={file.name}
			>{displayName(file.name)}</span
		>

		<span
			class="block truncate text-caption text-muted-foreground [unicode-bidi:isolate]"
			data-testid="files-drop-where"
			dir="auto"
			title={file.origin ?? ''}>{displayName(where)}</span
		>

		<span class="block truncate text-caption text-muted-foreground"
			>{[size(file.size), age(file.when)].filter((part) => part).join(' · ')}</span
		>
	</span>
</button>
