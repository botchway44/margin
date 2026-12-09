<script lang="ts">
	import { SearchInput } from '#lib/components/app/index.ts';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import { SearchArchivedToggle, SearchChatRow, SearchSectionHeader } from '#lib/components/app/search/index.ts';
	import { APP_NAME, ROUTES } from '#lib/constants/index.ts';
	import { ConversationSearch, type PagedResults } from '#lib/hooks/conversation-search.svelte.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { conversationsStore, deviceStore } from '#lib/stores/index.ts';
	import type { DatabaseConversation } from '#lib/types/database.js';
	import type { ConversationSearchSnippet } from '#lib/utils/conversation-search.ts';
	import { goto, shouldReplaceHistory } from '#lib/utils/navigation.ts';
	import { browser } from '$app/env';
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';

	let searchQuery = $state('');
	let searchInputRef = $state<HTMLInputElement | null>(null);
	/** The page search was opened from, for the installed app, which keeps no history to go back through. */
	let returnRoute: string | null = null;

	const term = $derived(searchQuery.trim());

	// The same two sections as the Search dialog, from the same shared state: Chats by name, In messages from the
	// ranked word index with the matched words marked. A page of each at a time, Load more at the end.
	const chatSearch = new ConversationSearch({
		canRun: () => true,
		getQuery: () => searchQuery.trim(),
		togglePin: (id) => conversationsStore.toggleConversationPin(id)
	});

	$effect(() => {
		const next = term;

		untrack(() => (next ? chatSearch.track(next) : chatSearch.clear()));
	});

	/** the archived list is whole: it has no next page */
	const noMore: PagedResults = { error: null, hasMore: false, items: [], loadMore: async () => {}, loadingMore: false };

	interface Section {
		chats: { conversation: DatabaseConversation; snippet?: ConversationSearchSnippet }[];
		id: string;
		loading: boolean;
		more: PagedResults;
		title: string;
	}

	const sections = $derived<Section[]>(
		term
			? [
					{
						chats: chatSearch.chats.map((conversation) => ({ conversation })),
						id: 'chats',
						loading: chatSearch.chatsLoading,
						more: chatSearch.chatsMore,
						title: 'Chats'
					},
					...(chatSearch.archivedShown ? [{ chats: chatSearch.archived.map((conversation) => ({ conversation })), id: 'archived', loading: false, more: noMore, title: 'Archived' }] : []),
					{
						chats: chatSearch.messages.map(({ conversation, snippet }) => ({ conversation, snippet })),
						id: 'messages',
						loading: chatSearch.messagesLoading,
						more: chatSearch.messagesMore,
						title: 'In messages'
					}
				].filter((section) => section.chats.length > 0 || section.loading || section.more.hasMore || section.more.error || (section.id === 'chats' && chatSearch.archived.length > 0))
			: []
	);

	// the search settled with nothing to show: the dialog's own words
	const noResults = $derived(Boolean(term) && sections.length === 0);

	// Search page is intended for mobile; on desktop the sidebar already exposes
	// in-place search, so bounce back to a new-chat tab without a history entry.
	$effect(() => {
		if (browser && !deviceStore.isMobile) {
			goto(resolve(ROUTES.START), { replace: true });
		}
	});

	afterNavigate(({ from }) => {
		returnRoute = from?.url.hash || null;
	});

	async function selectConversation(id: string) {
		await goto(RouterService.chat(id));
	}

	function handleBack() {
		if (!shouldReplaceHistory() && history.length > 1) {
			history.back();
		} else if (returnRoute) {
			void goto(returnRoute);
		} else {
			conversationsStore.openNewChat();
		}
	}
</script>

<svelte:head>
	<title>Search - {APP_NAME}</title>
</svelte:head>

<div class="fixed top-0 z-10 left-0 right-0 p-2">
	<SearchInput
		bind:ref={searchInputRef}
		bind:value={searchQuery}
		autofocus
		onClose={handleBack}
		placeholder="Search conversations..."
	/>
</div>

<div class="p-2 pt-16" data-testid="search-page" id="search-results">
	{#each sections as section, sectionIndex (section.id)}
		<div class="flex flex-col gap-0.5 {sectionIndex > 0 ? 'mt-3' : ''}" data-section={section.id} role="group">
			<SearchSectionHeader loading={section.loading} title={section.title} />

			{#each section.chats as { conversation, snippet } (`${section.id}-${conversation.id}`)}
				<SearchChatRow
					{conversation}
					entryId={`${section.id === 'messages' ? 'message' : 'chat'}-${conversation.id}`}
					onOpen={() => selectConversation(conversation.id)}
					onTogglePin={() => chatSearch.togglePin(conversation.id)}
					pinned={chatSearch.isPinned(conversation)}
					{snippet}
				/>
			{/each}

			{#if section.id !== 'archived'}
				<InfiniteSentinel list={section.more} rows={2} testid="search-{section.id}" />
			{/if}

			{#if section.id === 'chats' && chatSearch.archived.length > 0}
				<SearchArchivedToggle
					count={chatSearch.archived.length}
					onToggle={() => (chatSearch.showArchived = !chatSearch.showArchived)}
					shown={chatSearch.archivedShown}
				/>
			{/if}
		</div>
	{/each}

	{#if noResults}
		<p class="px-3 py-12 text-center text-body-sm text-muted-foreground" data-testid="search-empty">No results found</p>
	{:else if !term}
		<p class="px-3 py-12 text-center text-body-sm text-muted-foreground" data-testid="search-hint">Start typing to see results</p>
	{/if}
</div>
