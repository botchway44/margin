<script lang="ts">
	/** The one question of deleting a project. It says exactly what goes and what stays, because the folders belong to the person. */
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { Button } from '@ggml-org/llama-ui/ui/button';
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

<AlertDialog.Root onOpenChange={(value) => !value && onCancel()} {open}>
	<AlertDialog.Content data-testid="project-delete-dialog">
		<AlertDialog.Header>
			<AlertDialog.Title>Delete the project "{name}"?</AlertDialog.Title>

			<AlertDialog.Description data-testid="project-delete-words">{deleteWords(chats, folders)}</AlertDialog.Description>
		</AlertDialog.Header>

		{#if error}<p class="text-body-sm text-destructive" role="alert">{error}</p>{/if}

		<AlertDialog.Footer>
			<AlertDialog.Cancel class="max-lg:min-h-11" onclick={onCancel}>Cancel</AlertDialog.Cancel>

			<Button class="max-lg:min-h-11" data-testid="project-delete-confirm" disabled={busy} onclick={onConfirm} variant="destructive">Delete the project</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
