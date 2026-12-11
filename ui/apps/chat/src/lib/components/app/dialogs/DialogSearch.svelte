<script lang="ts">
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import {
		Archive,
		ArrowDown,
		ArrowUp,
		CornerDownLeft,
		MessageSquare,
		Pin,
		X
	} from '@lucide/svelte';
	import {
		ActionIcon,
		KeyboardShortcutInfo,
		ModelOrgAvatar,
		SearchArchivedToggle,
		SearchPinToggle,
		SearchSectionHeader,
		SearchSnippet
	} from '#lib/components/app/index.ts';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import { ModelsDiscoverDetailsContainer } from '#lib/components/app/models/discover/index.ts';
	import { LIST_ROW_COMPACT_CLASS } from '#lib/constants/css-classes.constants.ts';
	import {
		CONVERSATION_SEARCH_HUB_DEBOUNCE_MS,
		CONVERSATION_SEARCH_HUB_LIMIT,
		CONVERSATION_SEARCH_MATCH_LIMIT,
		CONVERSATION_SEARCH_RECENT_LIMIT,
		DISCOVER_ICON,
		ICON_CLASS_DEFAULT,
		ICON_CLASS_SM,
		ICON_CLASS_XS,
		SIDEBAR_ACTIONS_ITEMS,
		SIDEBAR_FOOTER_ITEMS
	} from '#lib/constants/index.ts';
	import { KeyboardKey, SidebarAction } from '#lib/enums/index.ts';
	import { ConversationSearch, type PagedResults } from '#lib/hooks/conversation-search.svelte.ts';
	import { useDebouncedSearch } from '#lib/hooks/use-debounced-search.svelte.ts';
	import { HuggingFaceService } from '#lib/services/index.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import {
		conversationsStore,
		deviceStore,
		modelsDiscoverStore,
		uiStore
	} from '#lib/stores/index.ts';
	import type { DatabaseConversation } from '#lib/types/database.js';
	import type { HfModelInfo } from '#lib/types/huggingface.js';
	import type { ConversationSearchSnippet } from '#lib/utils/conversation-search.ts';
	import { formatRelativeTime, isIMEComposing, orgOf } from '#lib/utils/index.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { type Component, untrack } from 'svelte';

	interface Props {
		open: boolean;
		/** Runs a sidebar action picked from the actions section. */
		onAction?: (action: SidebarAction) => void;
	}

	let { onAction, open = $bindable() }: Props = $props();

	interface SearchEntry {
		icon: Component;
		id: string;
		keys?: string[];
		label: string;
		meta?: string;
		/** Org whose avatar stands in for the icon, e.g. a Hub model's base org. */
		org?: string;
		pinned?: boolean;
		/** Pins or unpins the chat right here, so a found chat is kept without opening it first. */
		togglePin?: () => Promise<void>;
		/** Where the query matched, shown under the label */
		snippet?: ConversationSearchSnippet;
		run: () => void;
	}

	interface SearchSection {
		entries: SearchEntry[];
		/** Renders a toggle under the entries, revealing the chats filed away in the archive. */
		archivedToggle?: boolean;
		/** Results still on their way; the section shows while they load. */
		loading?: boolean;
		/** More results exist: the section ends with Load more (scrolling to it loads them too). */
		more?: PagedResults;
		title: string;
	}

	let query = $state('');
	let highlighted = $state(0);
	let inputRef = $state<HTMLInputElement | null>(null);
	/** The Hub repo picked from the results, shown in place of them. */
	let selectedModel = $state<SearchEntry | null>(null);

	const needle = $derived(query.trim().toLowerCase());
	const limit = $derived(
		needle ? CONVERSATION_SEARCH_MATCH_LIMIT : CONVERSATION_SEARCH_RECENT_LIMIT
	);

	function matches(label: string): boolean {
		return !needle || label.toLowerCase().includes(needle);
	}

	function chatEntry(
		conversation: DatabaseConversation,
		snippet?: ConversationSearchSnippet
	): SearchEntry {
		return {
			icon: conversation.archived ? Archive : MessageSquare,
			id: `chat-${conversation.id}`,
			label: conversation.name,
			meta: formatRelativeTime(conversation.lastModified),
			pinned: chatSearch.isPinned(conversation),
			run: () => close(() => goto(RouterService.chat(conversation.id))),
			snippet,
			togglePin: () => chatSearch.togglePin(conversation.id)
		};
	}

	const recentConversations = $derived(
		[...conversationsStore.conversations].sort((a, b) => b.lastModified - a.lastModified)
	);

	// The one chat search (hooks/conversation-search.svelte.ts), shared with the phone's Search page: Chats by name,
	// In messages from the ranked word index, a page of each at a time
	const chatSearch = new ConversationSearch({
		canRun: () => open,
		getQuery: () => query.trim(),
		togglePin: (id) => conversationsStore.toggleConversationPin(id)
	});

	// before typing, the newest chats already loaded; with a query, the store's answer
	const titleMatches = $derived(needle ? chatSearch.titleMatches : recentConversations);

	const hasArchivedMatches = $derived(chatSearch.archived.length > 0);

	const chatEntries = $derived(
		(needle ? chatSearch.chats : titleMatches.filter((conversation) => !conversation.archived).slice(0, limit)).map((conversation) =>
			chatEntry(conversation)
		)
	);

	const archivedEntries = $derived(chatSearch.archivedShown ? chatSearch.archived.map((conversation) => chatEntry(conversation)) : []);

	const contentEntries = $derived(
		chatSearch.messages.map(({ conversation, snippet }) => ({
			...chatEntry(conversation, snippet),
			id: `message-${conversation.id}`
		}))
	);

	// Discover data: the catalog suggestions, and Hugging Face matches once typing settles
	const isDiscoverEnabled = $derived(uiStore.isDiscoverEnabled);

	// the catalog loads once a session; opening the search asks for it if it has not yet.
	// untracked: fetch() toggles its loading flag synchronously
	$effect(() => {
		if (open && isDiscoverEnabled) untrack(() => void modelsDiscoverStore.fetch());
	});

	/** A Hub repo as a result; picking it shows the repo's details under the search. */
	function modelEntry(model: HfModelInfo, section: string): SearchEntry {
		const range = modelsDiscoverStore.cachedSizeRangeFor(model.id);
		const entry: SearchEntry = {
			icon: DISCOVER_ICON,
			id: `${section}-${model.id}`,
			label: model.id,
			meta: range
				? HuggingFaceService.formatSizeRange(range.min, range.max)
				: `${HuggingFaceService.formatDownloads(model.downloads)} downloads`,
			// the model's own org, the way the model cards show it
			org: orgOf(HuggingFaceService.getBaseModels(model)[0]) || orgOf(model.id),
			run: () => (selectedModel = entry)
		};

		return entry;
	}

	/** Back from a picked repo to the results it was picked from. */
	function clearSelectedModel() {
		selectedModel = null;
		inputRef?.focus();
	}

	const suggestedEntries = $derived.by((): SearchEntry[] =>
		isDiscoverEnabled && needle
			? modelsDiscoverStore.catalogModels
					.filter((model) => matches(model.id))
					.slice(0, limit)
					.map((model) => modelEntry(model, 'suggested'))
			: []
	);

	// the dialog keeps its own results: the Discover search stays as it was
	let hubResults = $state.raw<HfModelInfo[]>([]);

	const hubSearch = useDebouncedSearch({
		canRun: () => open && isDiscoverEnabled,
		debounceMs: CONVERSATION_SEARCH_HUB_DEBOUNCE_MS,
		getQuery: () => query.trim(),
		run: async (term, _signal, isCurrent) => {
			try {
				const results = await HuggingFaceService.searchByQuery(term, {
					limit: CONVERSATION_SEARCH_HUB_LIMIT
				});

				if (isCurrent()) hubResults = modelsDiscoverStore.baseOrgFirst(results);
			} catch {
				// offline or rate limited: the local results stand on their own
				if (isCurrent()) hubResults = [];
			}
		}
	});

	$effect(() => {
		const term = query.trim();
		const isOpen = open;
		const withHub = isDiscoverEnabled;

		untrack(() => {
			if (!isOpen || !term) {
				chatSearch.clear();
				hubSearch.cancel();
				hubResults = [];

				return;
			}

			chatSearch.track(term);

			if (!withHub) {
				hubSearch.cancel();
				hubResults = [];

				return;
			}

			hubSearch.setLoading(true);
			hubSearch.run(term);
		});
	});

	// a suggestion that matches is listed once, under the suggestions
	const hubEntries = $derived.by((): SearchEntry[] => {
		if (!needle) return [];

		const suggested = new Set(suggestedEntries.map((entry) => entry.label));

		return hubResults
			.filter((model) => !suggested.has(model.id))
			.map((model) => modelEntry(model, 'hub'));
	});

	const actionEntries = $derived.by((): SearchEntry[] =>
		// every sidebar action the sidebar shows but Search itself, which is what opened this
		// dialog, and the models manager on a phone, which picks its models in the selector
		[...SIDEBAR_ACTIONS_ITEMS, ...SIDEBAR_FOOTER_ITEMS]
			.filter(
				(item) =>
					item.action &&
					item.action !== SidebarAction.SEARCH &&
					uiStore.isSidebarActionShown(item.action) &&
					(item.action !== SidebarAction.MANAGE_MODELS || !deviceStore.isMobile)
			)
			.map((item) => ({
				icon: item.icon,
				id: `action-${item.action}`,
				keys: item.keys,
				label: item.tooltip,
				run: () => close(() => onAction?.(item.action!))
			}))
			.filter((entry) => matches(entry.label))
	);

	// your own chats first; the Hub answers last, so it comes last and never moves a row above it
	const sections = $derived<SearchSection[]>(
		[
			{
				archivedToggle: hasArchivedMatches,
				entries: chatEntries,
				loading: chatSearch.chatsLoading && !!needle,
				more: needle ? chatSearch.chatsMore : undefined,
				title: needle ? 'Chats' : 'Recents'
			},
			...(archivedEntries.length > 0 ? [{ entries: archivedEntries, title: 'Archived' }] : []),
			{
				entries: contentEntries,
				loading: chatSearch.messagesLoading && !!needle,
				more: needle ? chatSearch.messagesMore : undefined,
				title: 'In messages'
			},
			{ entries: suggestedEntries, title: 'Suggested models' },
			{ entries: actionEntries, title: 'Actions' },
			{
				entries: hubEntries,
				loading: hubSearch.isSearching && !!needle,
				title: 'On Hugging Face'
			}
			// the Chats section stays for its archive toggle even with no chat of its own to show
		].filter((section) => section.entries.length > 0 || section.loading || section.archivedToggle || section.more?.hasMore)
	);

	const entries = $derived(sections.flatMap((section) => section.entries));
	const activeIndex = $derived(Math.min(highlighted, entries.length - 1));

	const emptyMessage = $derived(needle ? 'No results found' : 'No chats yet');

	/** Closes the search first, so a dialog opened by `next` takes the focus. */
	function close(next: () => void) {
		handleOpenChange(false);
		next();
	}

	function move(step: number) {
		if (entries.length === 0) return;

		highlighted = (activeIndex + step + entries.length) % entries.length;
		document.getElementById(`search-result-${highlighted}`)?.scrollIntoView({ block: 'nearest' });
	}

	function handleKeydown(event: KeyboardEvent) {
		// while an IME is composing, Enter confirms a candidate and the arrows move through them
		if (isIMEComposing(event)) return;

		// a picked repo replaces the results: there is nothing to move through or open
		if (selectedModel) return;

		if (event.key === KeyboardKey.ARROW_DOWN) {
			event.preventDefault();
			move(1);
		} else if (event.key === KeyboardKey.ARROW_UP) {
			event.preventDefault();
			move(-1);
		} else if (event.key === KeyboardKey.ENTER) {
			event.preventDefault();
			entries[activeIndex]?.run();
		}
	}

	function handleOpenChange(nextOpen: boolean) {
		if (!nextOpen) {
			query = '';
			highlighted = 0;
			selectedModel = null;
			chatSearch.showArchived = false;
		}

		open = nextOpen;
	}
</script>

{#snippet hint(label: string, keys: (string | Component)[])}
	<span class="flex items-center gap-1.5">
		{label}

		<span class="flex items-center gap-1">
			{#each keys as Key, index (index)}
				<kbd
					class="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border/60 px-1 font-sans text-caption"
				>
					{#if typeof Key === 'string'}
						{Key}
					{:else}
						<Key class={ICON_CLASS_XS} />
					{/if}
				</kbd>
			{/each}
		</span>
	</span>
{/snippet}

{#snippet row(entry: SearchEntry, index: number | null, isActive: boolean)}
	<button
		aria-selected={isActive}
		class="flex w-full cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left text-body-sm max-md:py-3 max-md:text-body {LIST_ROW_COMPACT_CLASS} {isActive
			? 'bg-accent text-accent-foreground'
			: ''}"
		data-entry-id={entry.id}
		data-testid="search-row"
		id={index === null ? undefined : `search-result-${index}`}
		onclick={entry.run}
		onmousemove={() => {
			if (index !== null) highlighted = index;
		}}
		role="option"
		tabindex={-1}
		type="button"
	>
		{#if entry.org && HuggingFaceService.isEnabled()}
			<ModelOrgAvatar class="shrink-0" org={entry.org} size="size-icon-md" />
		{:else}
			<entry.icon class="{ICON_CLASS_DEFAULT} shrink-0 text-muted-foreground" />
		{/if}

		{#if entry.snippet}
			<SearchSnippet label={entry.label} snippet={entry.snippet} />
		{:else}
			<span class="min-w-0 flex-1 truncate">{entry.label}</span>
		{/if}

		{#if entry.togglePin}
			<!-- a pinned chat shows its pin always; any other shows it while the row is under the pointer or chosen -->
			<SearchPinToggle
				class={entry.pinned || isActive
					? 'opacity-100'
					: 'opacity-0 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100'}
				onToggle={entry.togglePin}
				pinned={Boolean(entry.pinned)}
			/>
		{:else if entry.pinned}
			<Pin aria-label="Pinned" class="{ICON_CLASS_SM} shrink-0 text-muted-foreground" />
		{/if}

		{#if entry.meta}
			<span class="max-w-2/5 shrink-0 truncate text-caption text-muted-foreground">
				{entry.meta}
			</span>
		{/if}

		{#if entry.keys && !deviceStore.isMobile}
			<KeyboardShortcutInfo class="opacity-100" keys={entry.keys} />
		{/if}

		{#if index !== null}
			<CornerDownLeft
				class="{ICON_CLASS_SM} shrink-0 max-md:hidden text-muted-foreground {isActive
					? 'opacity-100'
					: 'opacity-0'}"
			/>
		{/if}
	</button>
{/snippet}

{#snippet search()}
	<div class="border-b border-border/30 px-4 py-3 dark:border-border/20">
		<div class="flex items-center gap-2">
			<input
				bind:this={inputRef}
				bind:value={query}
				aria-activedescendant={entries.length > 0 && !selectedModel
					? `search-result-${activeIndex}`
					: undefined}
				aria-controls="search-results"
				aria-expanded="true"
				autocomplete="off"
				class="h-10 min-w-0 flex-1 border-0 bg-transparent px-1 text-title font-normal outline-none placeholder:text-muted-foreground focus:outline-none focus-visible:ring-0"
				oninput={() => {
					highlighted = 0;
					selectedModel = null;
				}}
				onkeydown={handleKeydown}
				placeholder="Search"
				role="combobox"
				spellcheck={false}
			/>

			<ActionIcon
				ariaLabel="Close search"
				class="size-8 shrink-0 text-muted-foreground"
				icon={X}
				iconSize={ICON_CLASS_DEFAULT}
				onclick={() => handleOpenChange(false)}
			/>
		</div>
	</div>

	{#if selectedModel}
		<!-- the picked repo stays in sight; picking it again goes back to the results -->
		<div class="border-b border-border/30 p-2 dark:border-border/20" role="listbox">
			{@render row({ ...selectedModel, run: clearSelectedModel }, null, true)}
		</div>

		<!-- the details pane leaves its right edge to its host, as Discover pads it -->
		<div class="min-h-0 flex-1 overflow-y-auto pr-6">
			<ModelsDiscoverDetailsContainer compact modelId={selectedModel.label} />
		</div>
	{:else}
		<div class="min-h-0 flex-1 overflow-y-auto p-2" id="search-results" role="listbox">
			{#each sections as section, sectionIndex (section.title)}
				{@const offset = sections
					.slice(0, sectionIndex)
					.reduce((total, previous) => total + previous.entries.length, 0)}

				<div class="flex flex-col gap-0.5 {sectionIndex > 0 ? 'mt-3' : ''}" role="group">
					<SearchSectionHeader loading={section.loading} title={section.title} />

					{#each section.entries as entry, entryIndex (entry.id)}
						{@const index = offset + entryIndex}
						{@const isActive = index === activeIndex && !deviceStore.isMobile}

						<!-- a phone has no keyboard to move a highlight with: no row is lit there -->
						{@render row(entry, index, isActive)}
					{/each}

					{#if section.more}
						<InfiniteSentinel list={section.more} rows={2} testid="search-{section.title === 'Chats' ? 'chats' : 'messages'}" />
					{/if}

					{#if section.archivedToggle}
						<SearchArchivedToggle
							count={chatSearch.archived.length}
							onToggle={() => {
								chatSearch.showArchived = !chatSearch.showArchived;
								highlighted = 0;
							}}
							shown={chatSearch.archivedShown}
						/>
					{/if}
				</div>
			{:else}
				<p class="px-3 py-12 text-center text-body-sm text-muted-foreground">{emptyMessage}</p>
			{/each}
		</div>
	{/if}

	<div
		class="flex items-center gap-5 border-t border-border/30 px-4 py-2.5 text-caption text-muted-foreground max-md:hidden dark:border-border/20"
	>
		{#if selectedModel}
			{@render hint('Back', ['Esc'])}
		{:else}
			{@render hint('Close', ['Esc'])}

			{@render hint('Navigate', [ArrowUp, ArrowDown])}

			<span class="ml-auto">{@render hint('Open', [CornerDownLeft])}</span>
		{/if}
	</div>
{/snippet}

<!-- like every dialog, a phone shows it full screen -->
<Dialog.Root onOpenChange={handleOpenChange} {open}>
	<Dialog.Content
		class="top-[12%] flex h-[min(36rem,76dvh)]! w-full max-w-3xl! md:w-[calc(100%-2rem)] translate-y-0 flex-col gap-0 overflow-hidden rounded-xl p-0"
		onEscapeKeydown={(event) => {
			// Esc steps back from a picked repo before it closes the search
			if (!selectedModel) return;

			event.preventDefault();
			clearSelectedModel();
		}}
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			inputRef?.focus();
		}}
	>
		<Dialog.Title class="sr-only">Search</Dialog.Title>

		{@render search()}
	</Dialog.Content>
</Dialog.Root>
