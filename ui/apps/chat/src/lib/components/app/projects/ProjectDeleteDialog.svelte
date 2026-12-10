<script lang="ts">
	/** The one question of deleting a project. It says exactly what goes and what stays, because the folders belong to the person. */
	import ProjectConfirmDialog from './ProjectConfirmDialog.svelte';
	import { deleteWords } from '#lib/utils/project-label.ts';

	interface Props {
		open: boolean;
		name: string;
		chats: number;
		folders: number;
		busy?: boolean;
		error?: string;
		onConfirm: () => void;
		onCancel: () => void;
	}

	let { busy = false, chats, error = '', folders, name, onCancel, onConfirm, open }: Props = $props();
</script>

<ProjectConfirmDialog {busy} confirmText="Delete the project" description={deleteWords(chats, folders)} destructive {error} {onCancel} {onConfirm} {open} testid="project-delete" title={`Delete the project "${name}"?`} />
