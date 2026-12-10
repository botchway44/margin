<script lang="ts">
	/**
	 * One project: its name, one short line, and three tabs, Chats, Files and Folders (each shows one kind of thing). A chat row opens the chat. Rename and Delete are on the page's menu.
	 * Nothing expands inside a row; each row navigates. Deleting asks ONE question and says exactly what goes and what stays.
	 */
	import ProjectDeleteDialog from './ProjectDeleteDialog.svelte';
	import ProjectFiles from './ProjectFiles.svelte';
	import ProjectFolders from './ProjectFolders.svelte';
	import ProjectNameDialog from './ProjectNameDialog.svelte';
	import ProjectTile from './ProjectTile.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { syncAfterProjectChange } from '#lib/services/project-sync.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { describeError, StoreError } from '#lib/services/store-error.ts';
	import { deleteProject, getProject, getProjectFiles, type ProjectDetail, type ProjectFiles as ProjectFilesList,promoteProject } from '#lib/services/workspaces.service.ts';
	import { chatStore } from '#lib/stores/chat/index.svelte.ts';
	import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
	import { projectsStore } from '#lib/stores/projects.svelte.ts';
	import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { filesLine } from '#lib/utils/project-files.ts';
	import { agoText } from '#lib/utils/project-label.ts';
	import { replyingWords } from '#lib/utils/replying-guard.ts';
	import { resolve } from '$app/paths';
	import ChatCircleIcon from 'phosphor-svelte/lib/ChatCircleIcon';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import { onMount } from 'svelte';

	let { id }: { id: string } = $props();

	let detail = $state<ProjectDetail | null>(null);
	let loadError = $state('');
	let gone = $state(false);
	let tab = $state<'chats' | 'files' | 'folders'>('chats');
	let files = $state<ProjectFilesList | null>(null);
	let filesError = $state('');
	let renaming = $state(false);
	let deleting = $state(false);
	let busy = $state(false);
	let dialogError = $state('');

	const gate = createLoadGate(() => ({ count: detail ? 1 : 0, failed: loadError !== '', loaded: detail !== null || gone }));
	const view = $derived(gate.view);

	async function load() {
		try {
			detail = await getProject(id);
			loadError = '';
		} catch (error) {
			if (error instanceof StoreError && error.status === 404) gone = true;
			else loadError = describeError(error);
		}
	}

	/** The Files tab and the header count. A failure here never hides the project: the Files tab says so and offers Retry. */
	async function loadFiles() {
		try {
			files = await getProjectFiles(id);
			filesError = '';
		} catch (error) {
			filesError = describeError(error);
		}
	}

	onMount(() => {
		void load();
		void loadFiles();
	});

	async function rename(name: string) {
		busy = true;
		dialogError = '';

		try {
			await promoteProject(id, name);
			renaming = false;
			await Promise.all([load(), syncAfterProjectChange([])]); // the sidebar and the chat menus show the new name
		} catch (error) {
			dialogError = describeError(error);
		}

		busy = false;
	}

	async function remove() {
		busy = true;
		dialogError = '';

		const replying = replyingWords(chatStore.getAllLoadingChats(), detail?.chats.map((chat) => chat.id) ?? [], 'project', 'Delete the project');

		if (replying) {
			dialogError = replying;
			busy = false;

			return;
		}

		try {
			await deleteProject(id);
			deleting = false;
			await syncAfterProjectChange(); // the chats left the project: the open one is read again
			await goto(resolve(ROUTES.PROJECTS));
		} catch (error) {
			dialogError = describeError(error);
		}

		busy = false;
	}

	/** A new chat that starts in this project: the empty new-chat screen opens (it clears what it held), then the project is set for the first message. */
	async function startChat(projectId: string): Promise<void> {
		await conversationsStore.openNewChat();
		conversationsStore.preferences.pendingWorkspaceId = projectId;
	}

	const tabs = $derived([
		{ id: 'chats' as const, label: `Chats (${detail?.chats.length ?? 0})` },
		{ id: 'files' as const, label: `Files (${files?.total ?? 0})` },
		{ id: 'folders' as const, label: `Folders (${detail?.folders.length ?? 0})` }
	]);
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="project-page">
	<nav class="flex items-center gap-1 text-body-sm text-muted-foreground">
		<a class="inline-flex min-h-11 items-center hover:text-foreground lg:min-h-0" href={resolve(ROUTES.PROJECTS)} onclick={(event) => { event.preventDefault(); void goto(resolve(ROUTES.PROJECTS)); }}>Projects</a>

		<span aria-hidden="true"> / </span>
	</nav>

	{#if gone}
		<p class="text-body-sm text-muted-foreground" data-testid="project-gone">This project is not there any more. It may have been deleted.</p>
	{:else if view === 'error'}
		<LoadError onretry={() => gate.retry(load)} testid="project" what="this project" />
	{:else if view === 'loading' || !detail}
		<div aria-busy="true" data-testid="project-loading"><SkeletonRows count={3} gapClass="gap-0" rowClass="h-[4.25rem] rounded-none border-b border-border" /></div>
	{:else}
		{@const projectId = detail.id}

		<div class="flex items-start justify-between gap-3">
			<div class="flex min-w-0 items-center gap-3">
				<ProjectTile name={detail.name} />

				<div class="min-w-0">
					<h1 class="font-serif text-display font-normal tracking-tight break-words" data-testid="project-title">{detail.name}</h1>

					<p class="text-body-sm text-muted-foreground" data-testid="project-line">{filesLine(detail.chats.length, detail.folders.length, files?.total ?? null)}</p>
				</div>
			</div>

			<div class="flex shrink-0 items-center gap-1">
			<Button class="max-lg:min-h-11" data-testid="project-new-chat" onclick={() => startChat(projectId)} size="sm">New chat</Button>

			<DropdownMenu.Root>
				<DropdownMenu.Trigger aria-label="Actions for this project" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="project-menu">
					<DotsThreeIcon size={20} weight="bold" />
				</DropdownMenu.Trigger>

				<DropdownMenu.Content align="end" class="min-w-44">
					<DropdownMenu.Item data-testid="project-pin" onclick={() => projectsStore.togglePin(projectId)}>{projectsStore.isPinned(projectId) ? 'Remove from the sidebar' : 'Pin to the sidebar'}</DropdownMenu.Item>

					<DropdownMenu.Item data-testid="project-rename" onclick={() => ((dialogError = ''), (renaming = true))}>{detail.project ? 'Rename' : 'Name this project'}</DropdownMenu.Item>

					<DropdownMenu.Item class="text-destructive" data-testid="project-delete" onclick={() => ((dialogError = ''), (deleting = true))}>Delete the project</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
			</div>
		</div>

		<div class="flex gap-1 border-b border-border" role="tablist">
			{#each tabs as item (item.id)}
				<button aria-selected={tab === item.id} class="min-h-11 border-b-2 px-3 text-body-sm lg:min-h-9 {tab === item.id ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}" data-testid="project-tab-{item.id}" onclick={() => (tab = item.id)} role="tab" type="button">{item.label}</button>
			{/each}
		</div>

		{#if tab === 'chats'}
			{#if detail.chats.length === 0}
				<p class="text-body-sm text-muted-foreground" data-testid="project-no-chats">No chats in this project yet. Open a chat’s menu and choose “Move to project”.</p>
			{:else}
				<div class="flex w-full flex-col" data-testid="project-chats">
					{#each detail.chats as chat (chat.id)}
						<HomeRow data={{ 'data-chat': chat.id }} icon={ChatCircleIcon} onopen={() => goto(RouterService.chat(chat.id))} subtitle={agoText(chat.lastModified)} testid="project-chat-row" title={chat.name || 'Untitled chat'} />
					{/each}
				</div>
			{/if}
		{:else if tab === 'files'}
			{#if files}
				<ProjectFiles {files} />
			{:else if filesError}
				<LoadError back={false} onretry={loadFiles} testid="project-files" what="this project’s files" />
			{:else}
				<div aria-busy="true" data-testid="project-files-loading"><SkeletonRows count={3} gapClass="gap-0" rowClass="h-[4.25rem] rounded-none border-b border-border" /></div>
			{/if}
		{:else}
			<ProjectFolders chatIds={detail.chats.map((chat) => chat.id)} folders={detail.folders} onchange={load} projectId={detail.id} />
		{/if}
	{/if}
</div>

<ProjectNameDialog busy={busy} confirmText="Save" description="The name shows in the sidebar and on the chats in this project." error={dialogError} initial={detail?.name ?? ''} onCancel={() => (renaming = false)} onConfirm={rename} open={renaming} title="Name this project" />

<ProjectDeleteDialog busy={busy} chats={detail?.chats.length ?? 0} error={dialogError} folders={detail?.folders.length ?? 0} name={detail?.name ?? ''} onCancel={() => (deleting = false)} onConfirm={remove} open={deleting} />
