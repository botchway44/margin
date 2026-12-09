<script lang="ts">
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { FolderX } from '@lucide/svelte';
	import { folderProblemText, forgetWorkspace } from '#lib/services/folder-guard.ts';
	import { folderState } from '#lib/stores/folder-state.svelte.ts';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	/**
	 * The folder the person opened is gone (moved, deleted, a disk that is not connected, or no longer readable).
	 * ONE message, two ways forward. The app keeps the folder's name until the person decides, so nothing is forgotten silently.
	 * Checked when the app starts and whenever the window comes back to the front.
	 */
	const problem = $derived(folderState.workspaceToShow);
	const canChoose = typeof window !== 'undefined' && typeof window.desktop?.openFolder === 'function';
	let busy = $state(false);

	onMount(() => {
		void folderState.refreshWorkspace();

		const look = () => void folderState.refreshWorkspace();

		window.addEventListener('focus', look);

		return () => window.removeEventListener('focus', look);
	});

	async function choose() {
		if (busy) return;

		busy = true;

		try {
			// the desktop app's own dialog: it sets the folder and reloads the page when one is chosen
			await window.desktop?.openFolder?.();
			await folderState.refreshWorkspace();
		} catch {
			toast.error('Margin could not open the folder dialog. Try again.');
		} finally {
			busy = false;
		}
	}

	async function withoutFolder() {
		if (busy) return;

		busy = true;

		if (await forgetWorkspace()) {
			await folderState.refreshWorkspace();
		} else {
			toast.error('Margin could not reach its store, so the folder is still remembered. Try again in a moment.');
		}

		busy = false;
	}
</script>

<AlertDialog.Root
	onOpenChange={(open) => {
		if (!open) folderState.dismissWorkspace();
	}}
	open={problem !== null}
>
	<AlertDialog.Content class="sm:max-w-xl" data-testid="folder-gone-dialog">
		<AlertDialog.Header>
			<AlertDialog.Title class="flex items-center gap-2">
				<FolderX class="size-icon-lg text-muted-foreground" />
				Your folder is not available
			</AlertDialog.Title>

			<AlertDialog.Description class="break-all" data-testid="folder-gone-text">
				{problem ? folderProblemText(problem.status, problem.folder) : ''}
				Your chats are safe.
			</AlertDialog.Description>
		</AlertDialog.Header>

		<AlertDialog.Footer class="gap-2 max-sm:flex-col">
			<Button
				class="max-sm:min-h-11"
				data-testid="folder-gone-without"
				disabled={busy}
				onclick={withoutFolder}
				variant="outline"
			>
				Open without a folder
			</Button>

			{#if canChoose}
				<Button
					class="max-sm:min-h-11"
					data-testid="folder-gone-choose"
					disabled={busy}
					onclick={choose}
				>
					Choose another folder
				</Button>
			{/if}
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
