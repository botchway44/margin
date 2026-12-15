<script lang="ts">
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import { ConversationSelection } from '#lib/components/app/index.ts';
	import type { ComponentProps } from 'svelte';

	interface Props {
		conversations: DatabaseConversation[];
		/** set when `conversations` is only the pages loaded so far (see ConversationSelection) */
		list?: ComponentProps<typeof ConversationSelection>['list'];
		loadRest?: () => Promise<DatabaseConversation[]>;
		onSearch?: (text: string) => void;
		messageCountMap?: Map<string, number>;
		mode: 'export' | 'import';
		onCancel: () => void;
		onConfirm: (selectedConversations: DatabaseConversation[]) => void;
		open?: boolean;
	}

	let {
		conversations,
		list,
		loadRest,
		messageCountMap = new Map(),
		mode,
		onCancel,
		onConfirm,
		onSearch,
		open = $bindable(false)
	}: Props = $props();

	let conversationSelectionRef: ConversationSelection | undefined = $state();

	let previousOpen = $state(false);

	$effect(() => {
		if (open && !previousOpen && conversationSelectionRef) {
			conversationSelectionRef.reset();
		} else if (!open && previousOpen) {
			onCancel();
		}

		previousOpen = open;
	});
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="z-1000000" />

		<Dialog.Content class="z-1000001 max-w-2xl">
			<Dialog.Header>
				<Dialog.Title>
					Select Conversations to {mode === 'export' ? 'Export' : 'Import'}
				</Dialog.Title>

				<Dialog.Description class="max-sm:mt-8 sm:pr-16">
					{#if mode === 'export'}
						Choose which conversations you want to export. Selected conversations will be downloaded
						as a JSON file.
					{:else}
						Choose which conversations you want to import. Selected conversations will be merged
						with your existing conversations.
					{/if}
				</Dialog.Description>
			</Dialog.Header>

			<ConversationSelection
				bind:this={conversationSelectionRef}
				{conversations}
				isOpen={open}
				{list}
				{loadRest}
				{messageCountMap}
				{mode}
				{onCancel}
				{onConfirm}
				{onSearch}
			/>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
