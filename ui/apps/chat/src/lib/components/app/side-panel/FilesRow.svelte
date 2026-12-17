<script lang="ts">
	/** One row of the Files view: icon, name, a path inside the folder, and how old it is. Picking it opens the file as a tab of its own. */
	import RevealButton from './RevealButton.svelte';
	import { LIST_ROW_CLASS } from '#lib/constants/css-classes.constants.ts';
	import type { ArtifactRow } from '#lib/services/home.service.ts';
	import { fileItem } from '#lib/stores/panel-tabs.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { revealable } from '#lib/services/reveal.service.ts';
	import { displayName, revealLabel } from '#lib/utils/files-path.ts';
	import { age } from '#lib/utils/panel-home.svelte.ts';
	import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon';
	import FileIcon from 'phosphor-svelte/lib/FileIcon';
	import FileTextIcon from 'phosphor-svelte/lib/FileTextIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
	import TableIcon from 'phosphor-svelte/lib/TableIcon';

	/** `showPath` false: the Folders view, where the path bar already says where the file is; `tabindex`: -1 for the rows of a list that moves the focus with the arrow keys; `rel`: the path inside the chat's folder (shown instead of `path`, which a chat's file keeps as `@chat/<chat>/...`); `chatName`: the project chat that made it */
	let { file, showPath = true, tabindex = 0 }: { file: ArtifactRow & { rel?: string; chatName?: string }; showPath?: boolean; tabindex?: number } = $props();

	const icons = { code: FileCodeIcon, data: TableIcon, document: FileTextIcon, image: ImageIcon, other: FileIcon, web: GlobeIcon };
	const Icon = $derived(icons[file.kind]);
	const shown = $derived(revealable(file.path));
	const where = $derived([showPath ? (file.rel ?? file.path) : '', file.chatName, age(file.modified)].filter((part) => part).join(' · '));
</script>

<div class="group/reveal relative">
	<button class="flex w-full min-w-0 items-center gap-2.5 text-left {shown ? 'pr-12' : ''} {LIST_ROW_CLASS}" data-rel={file.rel} data-testid="side-file" onclick={() => sidePanel.openTab(fileItem(file.path))} {tabindex} type="button">
		<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"><Icon size={16} /></span>

		<span class="min-w-0 flex-1">
			<span class="block truncate text-body-sm [unicode-bidi:isolate]" dir="auto" title={file.name}>{displayName(file.name)}</span>

			<span class="block truncate text-caption text-muted-foreground">{where}</span>
		</span>
	</button>

	<RevealButton label={revealLabel(file.name, 'file')} open={file.path} {tabindex} />
</div>
