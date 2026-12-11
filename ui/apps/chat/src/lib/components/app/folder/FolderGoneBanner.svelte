<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { FolderX } from '@lucide/svelte';
	import { chatFolderFor } from '#lib/services/chat-folder.ts';
	import { folderProblemText } from '#lib/services/folder-guard.ts';
	import { folderState } from '#lib/stores/folder-state.svelte.ts';
	import { chatStore, conversationsStore } from '#lib/stores/index.ts';
	import { toast } from 'svelte-sonner';

	/**
	 * Shown at the top of a chat whose folder is gone. The chat itself is untouched (every message is still there);
	 * only the folder its file tools work in is missing. Two ways forward, then the message goes away by itself.
	 */
	const conversation = $derived(conversationsStore.activeConversation);
	const problem = $derived(folderState.chatProblem(conversation?.id));
	const canChoose = typeof window !== 'undefined' && typeof window.desktop?.pickFolder === 'function';
	let busy = $state(false);

	async function choose() {
		if (busy || !conversation) return;

		busy = true;

		try {
			const chosen = await window.desktop?.pickFolder?.();

			if (chosen) {
				await conversationsStore.preferences.setCwd(chosen);
				await chatStore.recordCwdChange(chosen);
				await folderState.refreshChat(conversation.id, chosen);
			}
		} catch {
			toast.error('Margin could not open the folder dialog. Try again.');
		} finally {
			busy = false;
		}
	}

	async function withoutFolder() {
		if (busy || !conversation) return;

		busy = true;

		try {
			// the chat goes back to a folder of its own (made again if it was the one that went away)
			await chatFolderFor(conversation.id, true);
			await conversationsStore.preferences.setCwd(null);
			await chatStore.recordCwdChange(null);
			await folderState.refreshChat(conversation.id, null);
		} catch {
			toast.error("Margin could not change this chat's folder. Try again in a moment.");
		} finally {
			busy = false;
		}
	}
</script>

{#if problem}
	<!-- sticky: a long chat is scrolled to its end, so a notice at the top would be out of sight -->
	<div class="sticky top-(--page-top) z-20 -mx-4 bg-background px-4 pb-3 md:top-12 md:pt-2">
	<div
		class="mx-auto flex w-full max-w-3xl items-start gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3 text-body-sm max-md:flex-col"
		data-testid="folder-gone-banner"
		role="status"
	>
		<FolderX class="mt-0.5 size-icon-md shrink-0 text-muted-foreground" />

		<div class="min-w-0 flex-1">
			<p class="font-medium">This chat's folder is not available</p>

			<p class="mt-0.5 break-all text-muted-foreground" data-testid="folder-gone-banner-text">
				{folderProblemText(problem.status, problem.folder)} The chat is safe. Choose how to go on.
			</p>
		</div>

		<div class="flex shrink-0 gap-2 max-md:w-full max-md:flex-col">
			{#if canChoose}
				<Button
					class="max-md:min-h-11"
					data-testid="folder-gone-banner-choose"
					disabled={busy}
					onclick={choose}
					size="sm"
				>
					Choose another folder
				</Button>
			{/if}

			<Button
				class="max-md:min-h-11"
				data-testid="folder-gone-banner-without"
				disabled={busy}
				onclick={withoutFolder}
				size="sm"
				variant="outline"
			>
				Open without a folder
			</Button>
		</div>
	</div>
	</div>
{/if}
