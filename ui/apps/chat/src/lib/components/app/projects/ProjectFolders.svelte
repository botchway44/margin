<script lang="ts">
	/**
	 * A project's folders (docs/plans/workspaces.md Q5). Attaching a folder makes it a working folder of the project and gives NO access by itself:
	 * the level of each folder is "Asks each time" (the default) or "Always allowed" (chats in the project, and its scheduled tasks, use it without asking).
	 * "Allow once" is a chat's own answer on its permission card; it attaches nothing. Each step asks ONE thing: attach, always allow, or remove.
	 * Removing a folder takes its permission with it and never touches the folder on the Mac.
	 */
	import ProjectConfirmDialog from './ProjectConfirmDialog.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import { syncAfterProjectChange } from '#lib/services/project-sync.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { attachFolder, detachFolder, type FolderAccess, type ProjectFolder, projectsWithFolder } from '#lib/services/workspaces.service.ts';
	import { chatStore } from '#lib/stores/chat/index.svelte.ts';
	import { projectsStore } from '#lib/stores/projects.svelte.ts';
	import { accessWords, attachWords, folderLabelOf, removeWords } from '#lib/utils/project-label.ts';
	import { replyingWords } from '#lib/utils/replying-guard.ts';
	import CheckCircleIcon from 'phosphor-svelte/lib/CheckCircleIcon';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import FolderSimpleIcon from 'phosphor-svelte/lib/FolderSimpleIcon';
	import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';

	interface Props {
		projectId: string;
		folders: ProjectFolder[];
		/** the chats of the project (a reply in any of them blocks taking a folder off) */
		chatIds: string[];
		/** the project changed: read it again */
		onchange: () => Promise<void>;
	}

	let { chatIds, folders, onchange, projectId }: Props = $props();

	type Pending = { kind: 'attach'; path: string; also: string[] } | { kind: 'always'; folder: ProjectFolder } | { kind: 'remove'; folder: ProjectFolder };

	let pending = $state<Pending | null>(null);
	let busy = $state(false);
	let note = $state('');
	let noteIsError = $state(false);
	let dialogError = $state('');

	const canPick = typeof window !== 'undefined' && typeof window.desktop?.pickFolder === 'function';

	async function pick() {
		note = '';

		try {
			const chosen = await window.desktop?.pickFolder?.({ title: 'Choose a folder to attach to this project' });

			if (!chosen) return;

			const also = (await projectsWithFolder(chosen, projectId)).map((project) => project.name);

			dialogError = '';
			pending = { also, kind: 'attach', path: chosen };
		} catch (error) {
			note = describeError(error);
			noteIsError = true;
		}
	}

	async function run(work: () => Promise<unknown>, done: string) {
		busy = true;
		dialogError = '';

		try {
			await work();
			pending = null;
			note = done;
			noteIsError = false;
			await onchange();
			void projectsStore.refresh();
		} catch (error) {
			dialogError = describeError(error);
		}

		busy = false;
	}

	/** "Asks each time" needs no question: it only takes access away. */
	async function ask(folder: ProjectFolder) {
		if (busy) return; // (the menu item is not disabled while busy: a disabled item would keep the menu open)

		busy = true;
		note = '';

		try {
			await attachFolder(projectId, folder.path, 'ask');
			note = `${folder.label} now asks each time.`;
			noteIsError = false;
			await onchange();
		} catch (error) {
			note = describeError(error);
			noteIsError = true;
		}

		busy = false;
	}

	function confirm() {
		const current = pending;

		if (!current) return;

		if (current.kind === 'remove') {
			const words = replyingWords(chatStore.getAllLoadingChats(), chatIds, 'project', 'Remove the folder');

			if (words) return void (dialogError = words);
		}

		if (current.kind === 'attach') void run(() => attachFolder(projectId, current.path, 'ask'), `${folderLabelOf(current.path)} is attached. It asks each time.`);
		else if (current.kind === 'always') void run(() => attachFolder(projectId, current.folder.path, 'always'), `${current.folder.label} is always allowed for this project.`);
		else void run(async () => { const out = await detachFolder(projectId, current.folder.path);

 await syncAfterProjectChange(out.reset); }, `${current.folder.label} was removed from this project. The folder itself is untouched.`);
	}

	const levelOf = (access: FolderAccess) => (access === 'always' ? { icon: CheckCircleIcon, text: accessWords(access), tone: 'good' as const } : { icon: QuestionIcon, text: accessWords(access), tone: 'quiet' as const }); // a shape as well as a colour
	const problemOf = (status: ProjectFolder['status']) => ({ dot: 'down' as const, text: status === 'unreadable' ? 'Folder cannot be read' : 'Folder missing', tone: 'bad' as const });
</script>

<div class="flex flex-col gap-4">
	{#if canPick}
		<div><Button class="max-lg:min-h-11" data-testid="project-attach" onclick={pick} size="sm" variant="secondary">Attach a folder</Button></div>
	{/if}

	{#if folders.length === 0}
		<p class="text-body-sm text-muted-foreground" data-testid="project-no-folders">No folders attached to this project.{canPick ? ' Attach one so every chat in the project can work in it.' : ''}</p>
	{:else}
		<div class="flex w-full flex-col" data-testid="project-folders">
			{#each folders as folder (folder.path)}
				<HomeRow data={{ 'data-access': folder.access, 'data-path': folder.path }} icon={FolderSimpleIcon} status={folder.status === 'ok' ? levelOf(folder.access) : problemOf(folder.status)} subtitle={folder.alsoIn.length ? `${folder.path} · Also in ${folder.alsoIn.map((p) => p.name).join(', ')}` : folder.path} testid="project-folder-row" title={folder.label}>
					{#snippet actions()}
						<DropdownMenu.Root>
							<DropdownMenu.Trigger aria-label="Actions for {folder.label}" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="project-folder-menu">
								<DotsThreeIcon size={20} weight="bold" />
							</DropdownMenu.Trigger>

							<DropdownMenu.Content align="end" class="min-w-48">
								{#if folder.access === 'ask'}
									<DropdownMenu.Item data-testid="project-folder-always" onclick={() => ((dialogError = ''), (pending = { folder, kind: 'always' }))}>Always allow</DropdownMenu.Item>
								{:else}
									<DropdownMenu.Item data-testid="project-folder-ask" onclick={() => ask(folder)}>Ask each time</DropdownMenu.Item>
								{/if}

								<DropdownMenu.Item class="text-destructive" data-testid="project-folder-remove" onclick={() => ((dialogError = ''), (pending = { folder, kind: 'remove' }))}>Remove from project</DropdownMenu.Item>
							</DropdownMenu.Content>
						</DropdownMenu.Root>
					{/snippet}
				</HomeRow>
			{/each}
		</div>
	{/if}

	{#if note}<p class="text-body-sm {noteIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="project-folders-note" role="status">{note}</p>{/if}
</div>

<ProjectConfirmDialog
	busy={busy}
	confirmText={pending?.kind === 'remove' ? 'Remove the folder' : pending?.kind === 'always' ? 'Always allow' : 'Attach'}
	description={pending?.kind === 'attach' ? attachWords(pending.also) : pending?.kind === 'always' ? `Chats in this project, and its scheduled tasks, can read and change files in “${pending.folder.label}” without asking.` : pending?.kind === 'remove' ? removeWords() : ''}
	destructive={pending?.kind === 'remove'}
	error={dialogError}
	onCancel={() => (pending = null)}
	onConfirm={confirm}
	open={pending !== null}
	testid="project-folder"
	title={pending?.kind === 'attach' ? `Attach “${folderLabelOf(pending.path)}” to this project?` : pending?.kind === 'always' ? `Always allow “${pending.folder.label}”?` : pending?.kind === 'remove' ? `Remove “${pending.folder.label}” from this project?` : ''}
/>
