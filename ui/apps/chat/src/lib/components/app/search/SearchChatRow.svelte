<script lang="ts">
	/**
	 * One found chat on the phone's Search page: its name (and, for a chat found by what was said in it, the marked
	 * snippet), the pin, and when it was last used. Tapping the row opens the chat. The Search dialog draws the same
	 * pieces (SearchSnippet, SearchPinToggle) inside its own keyboard-driven row.
	 */
	import SearchPinToggle from './SearchPinToggle.svelte';
	import SearchSnippet from './SearchSnippet.svelte';
	import { Archive, MessageSquare } from '@lucide/svelte';
	import { LIST_ROW_COMPACT_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { ICON_CLASS_DEFAULT } from '#lib/constants/index.ts';
	import type { DatabaseConversation } from '#lib/types/database.js';
	import type { ConversationSearchSnippet } from '#lib/utils/conversation-search.ts';
	import { formatRelativeTime } from '#lib/utils/index.ts';

	interface Props {
		conversation: DatabaseConversation;
		/** the row's id in the results, e.g. `chat-<id>` or `message-<id>` */
		entryId: string;
		onOpen: () => void;
		onTogglePin: () => Promise<void>;
		pinned: boolean;
		snippet?: ConversationSearchSnippet;
	}

	let { conversation, entryId, onOpen, onTogglePin, pinned, snippet }: Props = $props();
	const Icon = $derived(conversation.archived ? Archive : MessageSquare);
</script>

<button
	class="flex min-h-12 w-full cursor-pointer items-center gap-2.5 px-2.5 py-3 text-left text-body {LIST_ROW_COMPACT_CLASS}"
	data-entry-id={entryId}
	data-testid="search-row"
	onclick={onOpen}
	type="button"
>
	<Icon class="{ICON_CLASS_DEFAULT} shrink-0 text-muted-foreground" />

	{#if snippet}
		<SearchSnippet label={conversation.name} {snippet} />
	{:else}
		<span class="min-w-0 flex-1 truncate">{conversation.name}</span>
	{/if}

	<!-- no hover on a phone: the pin is always there to tap -->
	<SearchPinToggle class="opacity-100" onToggle={onTogglePin} {pinned} />

	<span class="max-w-2/5 shrink-0 truncate text-caption text-muted-foreground">{formatRelativeTime(conversation.lastModified)}</span>
</button>
