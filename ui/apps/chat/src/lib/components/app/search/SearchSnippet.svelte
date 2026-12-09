<script lang="ts">
	/**
	 * The name of a chat and, under it, where the query matched: the stored excerpt with the matched words stronger.
	 * Drawn the same in the Search dialog and on the phone's Search page.
	 */
	import type { ConversationSearchSnippet } from '#lib/utils/conversation-search.ts';

	interface Props {
		label: string;
		snippet: ConversationSearchSnippet;
	}

	let { label, snippet }: Props = $props();
</script>

<span class="flex min-w-0 flex-1 flex-col">
	<span class="truncate">{label}</span>

	<span class="truncate text-caption text-muted-foreground">
		{#each snippet as part, at (at)}{#if part.hit}<mark
					class="bg-transparent font-medium text-foreground"
					data-testid="search-snippet-hit">{part.text}</mark
				>{:else}{part.text}{/if}{/each}
	</span>
</span>
