<script lang="ts">
	/** "Make this a project": the ONE question is the name. The chat stays where it is; it just becomes the first chat of a visible project. */
	import ProjectNameDialog from './ProjectNameDialog.svelte';
	import { describeError } from '#lib/services/store-error.ts';
	import { promoteProject } from '#lib/services/workspaces.service.ts';
	import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
	import { projectsStore } from '#lib/stores/projects.svelte.ts';

	let busy = $state(false);
	let error = $state('');

	const conversation = $derived(projectsStore.makingFor ? conversationsStore.conversations.find((c) => c.id === projectsStore.makingFor) : undefined);

	async function make(name: string) {
		const workspace = conversation?.workspaceId;

		if (!workspace) {
			error = 'This chat is not placed in a workspace yet, so it cannot become a project.';

			return;
		}

		busy = true;
		error = '';

		try {
			await promoteProject(workspace, name);
			await projectsStore.refresh();
			projectsStore.makingFor = null;
		} catch (failure) {
			error = describeError(failure);
		}

		busy = false;
	}
</script>

<ProjectNameDialog {busy} confirmText="Create project" description="This chat becomes the first chat of the project. Nothing moves, and you can add more chats and folders after." {error} onCancel={() => ((projectsStore.makingFor = null), (error = ''))} onConfirm={make} open={projectsStore.makingFor !== null} title="Name this project" />
