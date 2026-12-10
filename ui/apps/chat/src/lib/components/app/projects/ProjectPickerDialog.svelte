<script lang="ts">
	/**
	 * "Move to project": ONE question, which project. Each row is a tile, the name and one short line (what it holds). "New project" is the last row; it
	 * leads to the one-question name step, and makes the project with this chat in it. Nothing moves until a row is picked.
	 */
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import ProjectNameDialog from './ProjectNameDialog.svelte';
	import ProjectTile from './ProjectTile.svelte';
	import { describeError } from '#lib/services/store-error.ts';
	import { createProject, moveChat } from '#lib/services/workspaces.service.ts';
	import { replyingWords } from '#lib/utils/replying-guard.ts';
	import { syncAfterProjectChange } from '#lib/services/project-sync.ts';
	import { chatStore } from '#lib/stores/chat/index.svelte.ts';
	import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
	import { projectsStore } from '#lib/stores/projects.svelte.ts';
	import { movedWords, projectLine } from '#lib/utils/project-label.ts';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import { toast } from 'svelte-sonner';

	let naming = $state(false);
	let busy = $state(false);
	let error = $state('');

	const conv = $derived(projectsStore.movingFor);
	const conversation = $derived(conv ? conversationsStore.conversations.find((c) => c.id === conv) : undefined);
	// the project it is in is not offered: moving there is refused
	const choices = $derived(projectsStore.projects.filter((p) => p.id !== conversation?.workspaceId));

	function close() {
		projectsStore.movingFor = null;
		naming = false;
		error = '';
	}

	async function done(words: string, id: string) {
		await syncAfterProjectChange([id]);
		toast.success(words);
		close();
	}

	async function pick(id: string, name: string) {
		if (!conv || busy) return;

		const replying = replyingWords(chatStore.getAllLoadingChats(), [conv], 'chat', 'Move it');

		if (replying) {
			error = replying;

			return;
		}

		busy = true;
		error = '';

		try {
			const out = await moveChat(conv, id);

			await done(movedWords(name, out.cwdReset), conv);
		} catch (failure) {
			error = describeError(failure);
		}

		busy = false;
	}

	async function create(name: string) {
		if (!conv || busy) return;

		busy = true;
		error = '';

		try {
			await createProject(name, conv);
			await done(movedWords(name, false), conv);
		} catch (failure) {
			error = describeError(failure);
		}

		busy = false;
	}
</script>

<AlertDialog.Root onOpenChange={(value) => !value && close()} open={conv !== null && !naming}>
	<AlertDialog.Content data-testid="project-picker-dialog">
		<AlertDialog.Header>
			<AlertDialog.Title>Move to project</AlertDialog.Title>

			<AlertDialog.Description>Pick the project this chat joins. Its messages, files and notes go with it.</AlertDialog.Description>
		</AlertDialog.Header>

		<ul class="flex max-h-72 flex-col gap-1 overflow-y-auto" data-testid="project-picker-list">
			{#each choices as project (project.id)}
				<li>
					<button class="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent" data-testid="project-picker-row" disabled={busy} onclick={() => void pick(project.id, project.name)} type="button">
						<ProjectTile name={project.name} size="sm" />

						<span class="flex min-w-0 flex-col">
							<span class="truncate text-body-sm font-medium">{project.name}</span>

							<span class="truncate text-caption text-muted-foreground">{projectLine(project.chats, project.folders)}</span>
						</span>
					</button>
				</li>
			{/each}

			<li>
				<button class="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent" data-testid="project-picker-new" disabled={busy} onclick={() => (naming = true)} type="button">
					<span aria-hidden="true" class="flex size-6 shrink-0 items-center justify-center rounded-lg border border-dashed"><PlusIcon size={14} /></span>

					<span class="text-body-sm font-medium">New project</span>
				</button>
			</li>
		</ul>

		{#if error}<p class="text-body-sm text-destructive" data-testid="project-picker-error" role="alert">{error}</p>{/if}

		<AlertDialog.Footer>
			<AlertDialog.Cancel class="max-lg:min-h-11" onclick={close}>Cancel</AlertDialog.Cancel>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<ProjectNameDialog {busy} confirmText="Create and move" description="This chat becomes the first chat of the new project." {error} onCancel={() => ((naming = false), (error = ''))} onConfirm={create} open={conv !== null && naming} title="Name the new project" />
