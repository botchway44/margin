<script lang="ts">
	import { Card } from '@ggml-org/llama-ui/ui/card';
	import { ChatAttachmentsList, MarkdownContent, MentionText } from '#lib/components/app/index.ts';
	import AskSentCards from '#lib/components/app/ask/AskSentCards.svelte';
	import { AttachmentType } from '#lib/enums/attachment.enums.ts';
	import { settingsStore } from '#lib/stores/index.ts';
	import type { DatabaseMessageExtra, DatabaseMessageExtraSelection } from '#lib/types/database.js';

	interface Props {
		content: string;
		attachments?: DatabaseMessageExtra[];
		renderMarkdown?: boolean;
		textColorClass?: string;
		cardBgClass?: string;
		maxHeightStyle?: string;
		/** The message's id: marks the words as a part that can be pinned (utils/selection/text-range.ts). */
		pinMsg?: string;
	}

	let {
		attachments = [],
		cardBgClass = 'dark:bg-primary/15',
		content,
		maxHeightStyle = '',
		pinMsg,
		renderMarkdown = false,
		textColorClass = 'text-foreground'
	}: Props = $props();

	// the things the person selected in the side panel are cards (read only); every other attachment is as before
	const selected = $derived(attachments.filter((a): a is DatabaseMessageExtraSelection => a.type === AttachmentType.SELECTION));
	const files = $derived(attachments.filter((a) => a.type !== AttachmentType.SELECTION));
	let isMultiline = $state(false);
	let messageElement: HTMLElement | undefined = $state();
	const currentConfig = settingsStore.config;

	$effect(() => {
		if (!messageElement || !content.trim()) return;

		if (content.includes('\n')) {
			isMultiline = true;

			return;
		}

		const resizeObserver = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const element = entry.target as HTMLElement;
				const estimatedSingleLineHeight = 24; // Typical line height for text-md

				isMultiline = element.offsetHeight > estimatedSingleLineHeight * 1.5;
			}
		});

		resizeObserver.observe(messageElement);

		return () => {
			resizeObserver.disconnect();
		};
	});
</script>

{#if selected.length > 0}
	<div class="mb-2 max-w-4/5" data-testid="ask-sent">
		<AskSentCards extras={selected} />
	</div>
{/if}

{#if files.length > 0}
	<div class="mb-2 max-w-4/5">
		<ChatAttachmentsList
			attachments={files}
			conversationGallery
			imageHeight="max-h-40"
			imageWidth="w-auto max-w-full"
			readonly
		/>
	</div>
{/if}

{#if content.trim()}
	<Card
		class="chat-message-user-bubble max-w-4/5 overflow-y-auto rounded-2xl matte-sheen border-none bg-(--user-bubble-background) px-3.75 py-1.5 {textColorClass} backdrop-blur-md data-multiline:py-2.5 {cardBgClass}"
		data-multiline={isMultiline ? '' : undefined}
		data-pin-from={pinMsg ? 'you' : undefined}
		data-pin-msg={pinMsg}
		data-pin-part={pinMsg ? 'body' : undefined}
		style="{maxHeightStyle} overflow-wrap: anywhere; word-break: break-word;"
	>
		{#if renderMarkdown && currentConfig.renderUserContentAsMarkdown}
			<div bind:this={messageElement}>
				<MarkdownContent class="markdown-user-content" {content} />
			</div>
		{:else}
			<span bind:this={messageElement} class="text-md whitespace-pre-wrap"
				><MentionText {content} /></span
			>
		{/if}
	</Card>
{/if}
