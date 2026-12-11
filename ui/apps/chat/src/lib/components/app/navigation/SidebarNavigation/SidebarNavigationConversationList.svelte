<script lang="ts">
	import SidebarNavigationConversationItem from './SidebarNavigationConversationItem.svelte';
	import SidebarNavigationDropZone from './SidebarNavigationDropZone.svelte';
	import SidebarNavigationSectionHeading from './SidebarNavigationSectionHeading.svelte';
	import SidebarNavigationSelectionBar from './SidebarNavigationSelectionBar.svelte';
	import SidebarNavigationShowMore from './SidebarNavigationShowMore.svelte';
	import * as Collapsible from '@ggml-org/llama-ui/ui/collapsible';
	import { Pin } from '@lucide/svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import {
		PINNED_SECTION_PREVIEW,
		SIDEBAR_ROW_SLIDE_MS,
		SIDEBAR_SECTION_IDS,
		SIDEBAR_SECTION_PREVIEW_COUNT,
		SIDEBAR_SHOW_MORE_ROW_CLASS
	} from '#lib/constants/index.ts';
	import { SidebarSectionKind } from '#lib/enums/index.ts';
	import {
		conversationsStore,
		sidebarDragStore,
		uiStore
	} from '#lib/stores/index.ts';
	import { buildConversationTree } from '#lib/utils/index.ts';
	import { flip } from 'svelte/animate';
	import { slide } from 'svelte/transition';

	interface Props {
		class: string;
		conversations: DatabaseConversation[];
		currentChatId: string | undefined;
		isSelectionMode?: boolean;
		selectedIds?: Set<string>;
		onSelect: (id: string) => void;
		onStop: (id: string) => void;
		onToggleSelect?: (id: string) => void;
		onEnterSelectionMode?: (id: string) => void;
		onSelectionClick?: (id: string, options: { shiftKey: boolean }) => void;
		onRowMouseDown?: (id: string, event: MouseEvent) => void;
		visibleCount: number;
		allVisibleSelected: boolean;
		someVisibleSelected: boolean;
		allSelectedArePinned: boolean;
		pinStateIsMixed: boolean;
		onSelectAllToggle: () => void;
		onBulkArchive: () => void;
		onBulkPinToggle: () => void;
		onBulkExport: () => void;
		onBulkDelete: () => void;
		onCloseSelection: () => void;
	}

	let {
		allSelectedArePinned,
		allVisibleSelected,
		class: className,
		conversations: allConversations,
		currentChatId,
		isSelectionMode = false,
		onBulkArchive,
		onBulkDelete,
		onBulkExport,
		onBulkPinToggle,
		onCloseSelection,
		onEnterSelectionMode,
		onRowMouseDown,
		onSelect,
		onSelectAllToggle,
		onSelectionClick,
		onStop,
		onToggleSelect,
		pinStateIsMixed,
		selectedIds = new Set<string>(),
		someVisibleSelected,
		visibleCount
	}: Props = $props();

	// a scheduled run's chat lives on its job's page, not in Recents
	const conversations = $derived(allConversations.filter((conversation) => !conversation.scheduledRun));
	let conversationTree = $derived(buildConversationTree(conversations));

	let pinnedConversations = $derived(
		conversationTree.filter(({ conversation }) => conversation.pinned && !conversation.archived)
	);

	let unpinnedConversations = $derived(
		conversationTree.filter(
			({ conversation }) => !conversation.pinned && !conversation.archived
		)
	);

	// older chats come a page at a time: the end of Recent loads the next page (scrolling there, or the Load more button)
	const pager = {
		get error() {
			return conversationsStore.list.error;
		},
		get hasMore() {
			return conversationsStore.list.hasMore;
		},
		get items() {
			return conversationsStore.list.items;
		},
		get loadingMore() {
			return conversationsStore.list.loadingMore;
		},
		loadMore: () => conversationsStore.loadMoreConversations()
	};

	/** Recent shows its first rows until "Show more"; the next page is offered once the rows loaded are all in view. */
	const recentEndVisible = $derived(
		uiStore.isSidebarSectionExpanded(SIDEBAR_SECTION_IDS.RECENT) ||
			unpinnedConversations.length <= SIDEBAR_SECTION_PREVIEW_COUNT
	);

	/** How long the other sections take to slide aside for a moved one. */
	const SECTION_MOVE_MS = 200;

	// Pinned, then Recent; dragging a heading reorders them
	let savedSections = $derived(
		uiStore.orderSidebarSections([
			...(pinnedConversations.length > 0
				? [{ id: SIDEBAR_SECTION_IDS.PINNED as string, kind: SidebarSectionKind.PINNED as const }]
				: []),
			{ id: SIDEBAR_SECTION_IDS.RECENT as string, kind: SidebarSectionKind.RECENT as const }
		])
	);

	// while a section is dragged the others make room for it as it passes them
	let sections = $derived.by(() => {
		const order = sidebarDragStore.sectionOrder;

		if (!order) return savedSections;

		return [...savedSections].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
	});

	// a section lists its first chats until its "Show more" row opens all of it
	function previewOf<T extends { conversation: DatabaseConversation }>(
		sectionId: string,
		items: T[]
	): T[] {
		// a dragged chat leaves its section until it is dropped somewhere
		const shown = items.filter(({ conversation }) => conversation.id !== sidebarDragStore.convId);

		// Pinned lists every pinned chat: the ones the person chose to keep at hand are never behind "Show more"
		if (sectionId === SIDEBAR_SECTION_IDS.PINNED) return shown.slice(0, PINNED_SECTION_PREVIEW);

		return uiStore.isSidebarSectionExpanded(sectionId)
			? shown
			: shown.slice(0, SIDEBAR_SECTION_PREVIEW_COUNT);
	}

	function findConversation(convId: string) {
		return conversationsStore.conversations.find((item) => item.id === convId);
	}

	// a chat pinned but filed away is not in Pinned, so Pinned can still take it back
	function isPinned(convId: string): boolean {
		const conversation = findConversation(convId);

		return Boolean(conversation?.pinned && !conversation.archived);
	}

	// the chats Recent shows: not pinned, not archived
	function isRecent(convId: string): boolean {
		const conversation = findConversation(convId);

		return Boolean(conversation && !conversation.pinned && !conversation.archived);
	}

	/** Dropping on Pinned brings the chat back and pins it, wherever it came from. */
	async function handleDropPinned(convId: string) {
		const conversation = conversationsStore.conversations.find((item) => item.id === convId);

		if (!conversation) return;

		if (conversation.archived) await conversationsStore.setConversationArchived(convId, false);

		if (!conversation.pinned) await conversationsStore.toggleConversationPin(convId);
	}

	/** Dropping on Recent unpins the chat, and takes it back from the archive. */
	async function handleDropRecent(convId: string) {
		const conversation = conversationsStore.conversations.find((item) => item.id === convId);

		if (!conversation) return;

		if (conversation.pinned) await conversationsStore.toggleConversationPin(convId);

		if (conversation.archived) await conversationsStore.setConversationArchived(convId, false);
	}
</script>

	<!-- a phone spaces its sections a little wider than the rows inside them -->
	<div class="flex flex-1 flex-col gap-7 md:gap-4">
		{#each sections as section (section.id)}
			{@const isDragged = section.id === sidebarDragStore.sectionId}

			<!-- the dragged section follows the pointer and, let go, glides into its slot;
			     the others slide aside, the dragged one is already where the pointer is -->
			<div
				animate:flip={{ duration: isDragged ? 0 : SECTION_MOVE_MS }}
				style:transform={isDragged ? `translateY(${sidebarDragStore.sectionOffset}px)` : undefined}
				class={[
					// opaque under its tint, so the sections it passes do not show through
					isDragged && 'sidebar-drag-surface relative z-20 rounded-lg',
					isDragged &&
						sidebarDragStore.settling &&
						'transition-transform duration-200 ease-out-quint'
				]}
				data-sidebar-slot={section.id}
			>
				{#if section.kind === SidebarSectionKind.PINNED}
					{@render pinnedSection()}
				{:else}
					{@render recentSection()}
				{/if}
			</div>
		{/each}

		{#if isSelectionMode}
			<SidebarNavigationSelectionBar
				{allVisibleSelected}
				class="sticky top-0 z-10 m-2 mt-0"
				{onBulkArchive}
				{onBulkDelete}
				{onBulkExport}
				{onBulkPinToggle}
				onClose={onCloseSelection}
				{onSelectAllToggle}
				{pinStateIsMixed}
				selectedCount={selectedIds.size}
				selectedIds={[...selectedIds]}
				someSelectedPinned={allSelectedArePinned}
				{someVisibleSelected}
				{visibleCount}
			/>
		{/if}
	</div>

{#snippet showMore(sectionId: string, total: number)}
	{#if total > SIDEBAR_SECTION_PREVIEW_COUNT}
		<!-- only an opened section is long enough for its row to need to stick -->
		<li class={uiStore.isSidebarSectionExpanded(sectionId) ? SIDEBAR_SHOW_MORE_ROW_CLASS : 'p-0'}>
			<SidebarNavigationShowMore
				expanded={uiStore.isSidebarSectionExpanded(sectionId)}
				onToggle={() => uiStore.toggleSidebarSectionExpanded(sectionId)}
			/>
		</li>
	{/if}
{/snippet}

{#snippet conversationItem(conversation: DatabaseConversation, depth = 0)}
	<SidebarNavigationConversationItem
		conversation={{
			archived: conversation.archived,
			currNode: conversation.currNode,
			forkedFromConversationId: conversation.forkedFromConversationId,
			id: conversation.id,
			lastModified: conversation.lastModified,
			name: conversation.name,
			pinned: conversation.pinned,
			workspaceId: conversation.workspaceId
		}}
		{depth}
		isActive={currentChatId === conversation.id}
		isSelected={selectedIds.has(conversation.id)}
		{isSelectionMode}
		{onEnterSelectionMode}
		{onRowMouseDown}
		{onSelect}
		{onSelectionClick}
		{onStop}
		{onToggleSelect}
	/>
{/snippet}

{#snippet pinnedSection()}
	<SidebarNavigationDropZone
		class="flex flex-col gap-4 md:gap-0"
		holds={(convId) => isPinned(convId)}
		onDrop={handleDropPinned}
		sectionId={SIDEBAR_SECTION_IDS.PINNED}
	>
		{#snippet heading()}
			<div class="whitespace-nowrap {className}">
				<SidebarNavigationSectionHeading
					dragId={SIDEBAR_SECTION_IDS.PINNED}
					icon={Pin}
					label="Pinned"
					onToggle={() => uiStore.toggleSidebarSection(SIDEBAR_SECTION_IDS.PINNED)}
					open={uiStore.isSidebarSectionOpen(SIDEBAR_SECTION_IDS.PINNED)}
				/>
			</div>
		{/snippet}

		<Collapsible.Root open={uiStore.isSidebarSectionOpen(SIDEBAR_SECTION_IDS.PINNED)}
			><Collapsible.Content>
				<ul class="flex w-full min-w-0 flex-col md:gap-0.5 {className}">
					{#each previewOf(SIDEBAR_SECTION_IDS.PINNED, pinnedConversations) as { conversation, depth } (conversation.id)}
						<li
							transition:slide={{ duration: SIDEBAR_ROW_SLIDE_MS }}
							class="group/item relative p-0"
						>
							{@render conversationItem(conversation, depth)}
						</li>
					{/each}

				</ul>
			</Collapsible.Content></Collapsible.Root
		>
	</SidebarNavigationDropZone>
{/snippet}

{#snippet recentSection()}
	<SidebarNavigationDropZone
		class="flex flex-col whitespace-nowrap {className}"
		holds={(convId) => isRecent(convId)}
		onDrop={handleDropRecent}
		sectionId={SIDEBAR_SECTION_IDS.RECENT}
	>
		{#snippet heading()}
			<SidebarNavigationSectionHeading
				dragId={SIDEBAR_SECTION_IDS.RECENT}
				label="Recent conversations"
				onToggle={() => uiStore.toggleSidebarSection(SIDEBAR_SECTION_IDS.RECENT)}
				open={uiStore.isSidebarSectionOpen(SIDEBAR_SECTION_IDS.RECENT)}
			/>
		{/snippet}

		<Collapsible.Root open={uiStore.isSidebarSectionOpen(SIDEBAR_SECTION_IDS.RECENT)}
			><Collapsible.Content>
				<ul class="flex w-full min-w-0 flex-col md:gap-0.5">
					{#each previewOf(SIDEBAR_SECTION_IDS.RECENT, unpinnedConversations) as { conversation, depth } (conversation.id)}
						<li
							transition:slide={{ duration: SIDEBAR_ROW_SLIDE_MS }}
							class="group/item relative p-0"
						>
							{@render conversationItem(conversation, depth)}
						</li>
					{/each}

					{#if !conversationsStore.list.loaded}
						<li aria-busy="true" class="p-0" data-testid="sidebar-loading">
							<SkeletonRows count={5} gapClass="gap-1" rowClass="h-9 rounded-lg" />
						</li>
					{:else if conversations.length === 0 && conversationsStore.list.error}
						<li class="px-2 py-4 text-center" data-testid="sidebar-error">
							<p class="mb-2 text-body-sm text-muted-foreground">Can't reach the chat store.</p>

							<button class="min-h-11 text-body-sm underline underline-offset-2" data-testid="sidebar-retry" onclick={() => void conversationsStore.loadConversations()} type="button">Retry</button>
						</li>
					{:else if conversations.length === 0 && !conversationsStore.list.hasMore}
						<li class="px-2 py-4 text-center">
							<p class="mb-4 p-4 text-body-sm text-muted-foreground">No conversations yet</p>
						</li>
					{/if}

					{@render showMore(SIDEBAR_SECTION_IDS.RECENT, unpinnedConversations.length)}

					{#if recentEndVisible}
						<li class="p-0">
							<InfiniteSentinel list={pager} testid="sidebar" />
						</li>
					{/if}
				</ul>
			</Collapsible.Content></Collapsible.Root
		>
	</SidebarNavigationDropZone>
{/snippet}
