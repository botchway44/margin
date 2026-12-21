<script lang="ts">
	/**
	 * "This chat" (C-497): every folder the chat works in, as one list of rows in sections, never a tree. "Made in this chat" is the chat's own work folder (no machine path), "Attached folders" are
	 * the project's, and a working folder that is not attached is named for what it is. Picking a row goes into that folder, one level at a time. A folder Margin does not hand out (the whole
	 * disk, the home folder, Margin's own data) is counted and said, never silently missing. What can be done to a folder is on its row; adding one is below the list.
	 */
	import FilesDropRow from './FilesDropRow.svelte';
	import FilesRootRow from './FilesRootRow.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import ProjectConfirmDialog from '#lib/components/app/projects/ProjectConfirmDialog.svelte';
	import type { ChatAttachment } from '#lib/services/chat-attachments.service.ts';
	import type { ChatRoots } from '#lib/services/chat-roots.service.ts';
	import type { RootActions } from '#lib/utils/files-root-actions.svelte.ts';
	import { attachWords, folderLabelOf, removeWords } from '#lib/utils/project-label.ts';

	let {
		actions,
		chat,
		drops = [],
		onopen,
		roots,
		tabindex
	}: {
		actions: RootActions;
		chat: string;
		/** the files dropped into the chat; the section is not drawn when there are none */
		drops?: ChatAttachment[];
		onopen: (key: string) => void;
		roots: ChatRoots;
		tabindex: (key: string) => number;
	} = $props();

	const own = $derived(roots.roots.filter((r) => r.own));
	const attached = $derived(roots.roots.filter((r) => !r.own && r.attached));
	const working = $derived(roots.roots.filter((r) => !r.own && !r.attached));
	const sections = $derived(
		[
			{ id: 'own', rows: own, title: 'Made in this chat' },
			{ id: 'attached', rows: attached, title: 'Attached folders' },
			{ id: 'working', rows: working, title: 'Working folder' }
		].filter((s) => s.rows.length > 0)
	);
	const left = $derived(roots.leftOut.count);
	const pending = $derived(actions.pending);

	function words(): string {
		if (pending === null) return '';

		if (pending.kind === 'attach') return attachWords(pending.also, actions.project, 'by making it the working folder');

		// a chat that is not in a project, or the only chat of one, has just itself to say; only a project with several chats names how many
		const touches =
			pending.project === null
				? 'It comes off this chat.'
				: pending.chats === 1
					? `It comes off “${pending.project}”. This chat is the only one in it.`
					: `It comes off “${pending.project}” for all ${pending.chats} chats in it, not only this one.`;

		return `${touches} ${removeWords(pending.project !== null)}`;
	}
</script>

<div data-testid="files-home">
	{#each sections as section (section.id)}
		<h3
			class="px-2 pt-2 pb-1 text-caption font-medium text-muted-foreground"
			data-testid="files-section-{section.id}"
		>
			{section.title}
		</h3>

		<div aria-label={section.title} role="list">
			{#each section.rows as row (row.key + row.path)}
				<div role="listitem">
					<FilesRootRow
						{actions}
						onopen={() => onopen(row.key)}
						{row}
						tabindex={tabindex(row.key)}
					/>
				</div>
			{/each}
		</div>
	{/each}

	{#if drops.length > 0}
		<h3 class="px-2 pt-2 pb-1 text-caption font-medium text-muted-foreground" data-testid="files-section-drops">Dropped into this chat</h3>

		<div aria-label="Dropped into this chat" role="list">
			{#each drops as file (file.messageId + '/' + file.index)}
				<div role="listitem"><FilesDropRow {chat} {file} tabindex={tabindex(`@drop/${chat}/${file.messageId}/${file.index}`)} /></div>
			{/each}
		</div>
	{/if}

	{#if left > 0}
		<p class="px-2 pt-2 text-caption text-muted-foreground" data-testid="files-left-out">
			{left === 1 ? '1 folder is' : `${left} folders are`} not shown: {roots.leftOut.reasons.join(
				', '
			)}.
		</p>
	{/if}

	{#if actions.note}
		<p
			class="px-2 pt-2 text-caption {actions.note.bad
				? 'text-destructive'
				: 'text-muted-foreground'}"
			data-testid="files-root-note"
			role="status"
		>
			{actions.note.text}
		</p>
	{/if}

	{#if actions.canAdd}
		<div class="px-2 pt-3">
			<Button
				class="max-lg:min-h-11"
				data-testid="files-add-folder"
				onclick={() => void actions.pick()}
				size="sm"
				variant="secondary">Add a folder</Button
			>
		</div>
	{/if}
</div>

<ProjectConfirmDialog
	busy={actions.busy}
	confirmText={pending?.kind === 'remove' ? 'Take it off' : 'Add the folder'}
	description={words()}
	destructive={pending?.kind === 'remove'}
	error={actions.error}
	onCancel={() => actions.cancel()}
	onConfirm={() => void actions.confirm()}
	open={pending !== null}
	testid="files-root"
	title={pending === null
		? ''
		: pending.kind === 'remove'
			? `Take “${pending.row.label}” off ${pending.project === null ? 'this chat' : `“${pending.project}”`}?`
			: `Add “${folderLabelOf(pending.path)}” to this chat?`}
/>
