<script lang="ts">
	import { describeError } from '#lib/services/store-error.ts';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import {
		Archive,
		ArrowDown,
		ArrowUp,
		CornerDownLeft,
		Loader2,
		MessageSquare,
		Pin,
		PinOff,
		X
	} from '@lucide/svelte';
	import { ActionIcon, KeyboardShortcutInfo, ModelOrgAvatar } from '#lib/components/app/index.ts';
	import { LIST_ROW_COMPACT_CLASS } from '#lib/constants/css-classes.constants.ts';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import { ModelsDiscoverDetailsContainer } from '#lib/components/app/models/discover/index.ts';
	import {
		CONVERSATION_SEARCH_CONTENT_DEBOUNCE_MS,
		CONVERSATION_SEARCH_CONTENT_LIMIT,
		CONVERSATION_SEARCH_HUB_DEBOUNCE_MS,
		CONVERSATION_SEARCH_TITLE_DEBOUNCE_MS,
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
	import { useDebouncedSearch } from '#lib/hooks/use-debounced-search.svelte.ts';
	import {
		type ConversationContentMatch,
		ConversationContentSearch,
		HuggingFaceService
	} from '#lib/services/index.ts';
	import { DatabaseService } from '#lib/services/database.service.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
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
	import { SvelteMap } from 'svelte/reactivity';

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

	/** What the end of a section needs to load its next page (see InfiniteSentinel). */
	interface PagedResults {
		error: string | null;
		hasMore: boolean;
		items: unknown[];
		loadMore: () => Promise<void>;
		loadingMore: boolean;
	}

	let query = $state('');
	/** Whether the chats filed away in the archive join the results. */
	let showArchived = $state(false);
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

	/** What a pin or unpin here just made of a chat, until the list is read again: a found chat may be older than the ones the store holds. */
	const pinNow = new SvelteMap<string, boolean>();

	function chatEntry(
		conversation: DatabaseConversation,
		snippet?: ConversationSearchSnippet
	): SearchEntry {
		return {
			icon: conversation.archived ? Archive : MessageSquare,
			id: `chat-${conversation.id}`,
			label: conversation.name,
			meta: formatRelativeTime(conversation.lastModified),
			pinned: pinNow.get(conversation.id) ?? conversation.pinned,
			run: () => close(() => goto(RouterService.chat(conversation.id))),
			snippet,
			togglePin: async () => {
				pinNow.set(conversation.id, await conversationsStore.toggleConversationPin(conversation.id));
			}
		};
	}

	const recentConversations = $derived(
		[...conversationsStore.conversations].sort((a, b) => b.lastModified - a.lastModified)
	);

	// Titles are searched in the chat store a page at a time, so a thousand chats never load to answer a query. Names only:
	// what was said inside a chat is the "In messages" section's ranked search, and must not crowd the names out of the page
	let titleTerm = '';
	const titleList = new InfiniteList<DatabaseConversation>(
		(cursor) =>
			DatabaseService.getConversationsPage({
				cursor,
				limit: CONVERSATION_SEARCH_MATCH_LIMIT,
				q: titleTerm,
				runs: false,
				scope: 'name'
			}),
		(conversation) => conversation.id,
		(conversation) => conversation.lastModified
	);
	const titleSearch = useDebouncedSearch({
		canRun: () => open,
		debounceMs: CONVERSATION_SEARCH_TITLE_DEBOUNCE_MS,
		getQuery: () => query.trim(),
		run: async (term, _signal, isCurrent) => {
			titleTerm = term;
			await titleList.loadFirst();

			if (!isCurrent()) return;
		}
	});

	// before typing, the newest chats already loaded; with a query, the store's answer
	const titleMatches = $derived(
		needle
			? titleList.items.filter((conversation) => matches(conversation.name))
			: recentConversations
	);

	// a filed-away chat counts toward the toggle whether the query met its title or its
	// messages, so a chat matched only by what was said in it is still uncoverable
	const archivedMatchConversations = $derived.by((): DatabaseConversation[] => {
		if (!needle) return [];

		const byId = new SvelteMap<string, DatabaseConversation>();

		for (const conversation of titleMatches) {
			if (conversation.archived) byId.set(conversation.id, conversation);
		}

		for (const { conversation } of contentMatches) {
			if (conversation.archived && !byId.has(conversation.id)) {
				byId.set(conversation.id, conversation);
			}
		}

		return [...byId.values()];
	});

	const hasArchivedMatches = $derived(archivedMatchConversations.length > 0);

	// the archive folds itself away once its chats stop matching, and with the query
	$effect(() => {
		if (!hasArchivedMatches) showArchived = false;
	});

	const chatEntries = $derived(
		titleMatches
			.filter((conversation) => !conversation.archived)
			.slice(0, needle ? undefined : limit)
			.map((conversation) => chatEntry(conversation))
	);

	const archivedEntries = $derived(
		showArchived
			? archivedMatchConversations.map((conversation) => chatEntry(conversation))
			: []
	);

	// chats found by what was said in them, not by their title: the store's ranked word search, asked once typing settles, a page at a time
	let contentMatches = $state.raw<ConversationContentMatch[]>([]);
	let contentScan: ConversationContentSearch | null = null;
	let contentDone = $state(true);
	let contentLoadingMore = $state(false);
	let contentError = $state<string | null>(null);

	const contentMore: PagedResults = {
		get error() {
			return contentError;
		},
		get hasMore() {
			return !contentDone;
		},
		get items() {
			return contentMatches;
		},
		async loadMore() {
			const scan = contentScan;

			if (!scan || contentLoadingMore || scan.done) return;

			contentLoadingMore = true;
			contentError = null;

			try {
				const more = await scan.more(CONVERSATION_SEARCH_CONTENT_LIMIT);

				if (scan === contentScan) {
					contentMatches = [...contentMatches, ...more];
					contentDone = scan.done;
				}
			} catch (error) {
				contentError = describeError(error);
			} finally {
				contentLoadingMore = false;
			}
		},
		get loadingMore() {
			return contentLoadingMore;
		}
	};

	const contentSearch = useDebouncedSearch({
		canRun: () => open,
		debounceMs: CONVERSATION_SEARCH_CONTENT_DEBOUNCE_MS,
		getQuery: () => query.trim(),
		run: async (term, _signal, isCurrent) => {
			const scan = new ConversationContentSearch(term);

			try {
				const found = await scan.more(CONVERSATION_SEARCH_CONTENT_LIMIT, isCurrent);

				if (!isCurrent()) return;

				contentScan = scan;
				contentMatches = found;
				contentDone = scan.done;
				contentError = null;
			} catch {
				if (isCurrent()) {
					contentScan = null;
					contentMatches = [];
					contentDone = true;
				}
			}
		}
	});

	const contentEntries = $derived(
		needle
			? contentMatches
					// a filed-away chat does not slip in through its messages: it shows in Archived;
					// a chat already listed by its title is not listed twice
					.filter(({ conversation }) => !conversation.archived && !titleMatches.some((c) => c.id === conversation.id))
					.map(({ conversation, snippet }) => ({
						...chatEntry(conversation, snippet),
						id: `message-${conversation.id}`
					}))
			: []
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
				titleSearch.cancel();
				contentSearch.cancel();
				hubSearch.cancel();
				contentMatches = [];
				contentScan = null;
				contentDone = true;
				hubResults = [];

				return;
			}

			titleSearch.setLoading(true);
			titleSearch.run(term);
			contentSearch.setLoading(true);
			contentSearch.run(term);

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
				loading: titleSearch.isSearching && !!needle,
				more: needle ? titleList : undefined,
				title: needle ? 'Chats' : 'Recents'
			},
			...(archivedEntries.length > 0 ? [{ entries: archivedEntries, title: 'Archived' }] : []),
			{
				entries: contentEntries,
				loading: contentSearch.isSearching && !!needle,
				more: needle ? contentMore : undefined,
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
			showArchived = false;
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
			<span class="flex min-w-0 flex-1 flex-col">
				<span class="truncate">{entry.label}</span>

				<span class="truncate text-caption text-muted-foreground">
					{#each entry.snippet as part, at (at)}{#if part.hit}<mark
								class="bg-transparent font-medium text-foreground"
								data-testid="search-snippet-hit">{part.text}</mark
							>{:else}{part.text}{/if}{/each}
				</span>
			</span>
		{:else}
			<span class="min-w-0 flex-1 truncate">{entry.label}</span>
		{/if}

		{#if entry.togglePin}
			<!-- a pinned chat shows its pin always; any other shows it while the row is under the pointer or chosen -->
			<span
				aria-label={entry.pinned ? 'Unpin conversation' : 'Pin conversation'}
				class="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:text-foreground max-md:size-11 {entry.pinned || isActive
					? 'opacity-100'
					: 'opacity-0 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100'}"
				data-pinned={entry.pinned ? 'true' : 'false'}
				data-testid="search-pin"
				onclick={(event) => {
					event.stopPropagation();
					void entry.togglePin?.();
				}}
				onkeydown={(event) => {
					// Enter and Space press the pin, not the row; Escape and the arrows stay the dialog's
					if (event.key === 'Enter' || event.key === ' ') {
						event.stopPropagation();
						event.preventDefault();
						void entry.togglePin?.();
					}
				}}
				role="button"
				tabindex={-1}
			>
				{#if entry.pinned}<PinOff class={ICON_CLASS_SM} />{:else}<Pin class={ICON_CLASS_SM} />{/if}
			</span>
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
					<p
						class="flex items-center gap-1.5 px-2.5 pt-1 pb-1.5 text-label-sm text-muted-foreground"
					>
						{section.title}

						{#if section.loading}
							<Loader2 aria-label="Searching" class="{ICON_CLASS_XS} animate-spin" />
						{/if}
					</p>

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
						<!-- the filed-away chats a query matched, one click away -->
						<button
							class="text-muted-foreground hover:text-foreground flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-body-sm transition-colors max-md:rounded-xl max-md:py-3"
							onclick={() => {
								showArchived = !showArchived;
								highlighted = 0;
							}}
							type="button"
						>
							<Archive class="{ICON_CLASS_DEFAULT} shrink-0" />

							<span class="min-w-0 flex-1 truncate">
								{#if showArchived}
									Hide archived
								{:else}
									Show {archivedMatchConversations.length} archived
								{/if}
							</span>
						</button>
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
