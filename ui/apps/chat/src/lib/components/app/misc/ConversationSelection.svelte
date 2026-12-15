<script lang="ts">
	import InfiniteSentinel from './InfiniteSentinel.svelte';
	import { SearchInput } from '@ggml-org/llama-ui/app/forms';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Checkbox } from '@ggml-org/llama-ui/ui/checkbox';
	import { ScrollArea } from '@ggml-org/llama-ui/ui/scroll-area';
	import { UI_DATA_ATTRS } from '#lib/constants/index.ts';
	import { useMarqueeSelection } from '#lib/hooks/use-marquee-selection.svelte.ts';
	import { chosen, newlyShown, restAfterToggleAll } from '#lib/utils/page-selection.ts';
	import { SvelteSet } from 'svelte/reactivity';

	/** The list when it loads a page at a time (an InfiniteList): the picker then ends with Load more and a search asks the store. */
	interface PagedList {
		hasMore: boolean;
		loadingMore: boolean;
		error: string | null;
		items: unknown[];
		loadMore: () => Promise<void>;
	}

	interface Props {
		conversations: DatabaseConversation[];
		/** set when `conversations` is only the pages loaded so far */
		list?: PagedList;
		/** reads every chat once, for "everything" when pages are still unloaded */
		loadRest?: () => Promise<DatabaseConversation[]>;
		/** a search typed in a paged picker: the store finds the chats by name, not only the loaded ones */
		onSearch?: (text: string) => void;
		messageCountMap?: Map<string, number>;
		mode: 'export' | 'import';
		onCancel: () => void;
		onConfirm: (selectedConversations: DatabaseConversation[]) => void;
		isOpen?: boolean;
	}

	let {
		conversations,
		isOpen = true,
		list,
		loadRest,
		messageCountMap = new Map(),
		mode,
		onCancel,
		onConfirm,
		onSearch
	}: Props = $props();

	let searchQuery = $state('');
	let selectedIds = $state.raw<SvelteSet<string>>(getInitialSelectedIds());
	/** every chat shown so far: only these can be unticked */
	let known = new Map<string, DatabaseConversation>();
	/** whether the chats not loaded yet are chosen too (all start chosen, as they always did) */
	let rest = $state(true);
	/** a search was typed: the list then holds only the matches, so it says nothing about whether other pages are unloaded */
	let searched = $state(false);
	/** bumped when `known` grows, so the counts below follow it */
	let knownTick = $state(0);
	let confirming = $state(false);
	let failure = $state('');

	function getInitialSelectedIds(): SvelteSet<string> {
		return new SvelteSet(conversations.map((c) => c.id));
	}

	// a page that arrives joins the choice the person made for "the rest"
	$effect(() => {
		const fresh = newlyShown(known, conversations);

		if (fresh.length > 0) knownTick += 1;

		if (!rest || fresh.length === 0) return;

		const next = new SvelteSet(selectedIds);

		for (const row of fresh) next.add(row.id);

		selectedIds = next;
	});

	/** chats exist that this picker has not loaded (or cannot tell, after a search): choosing "the rest" must read them */
	let maybeUnloaded = $derived(!!list && (list.hasMore || searched));

	/** chats seen and unticked: with the rest chosen, these are the only ones left out */
	let unticked = $derived.by(() => {
		void knownTick;

		let count = 0;

		for (const id of known.keys()) if (!selectedIds.has(id)) count += 1;

		return count;
	});

	/** the unloaded chats are chosen, so the total is not known: say "all", never "N+" */
	let openEnded = $derived(maybeUnloaded && rest);

	/** nothing is chosen: no loaded row is ticked and the chats not loaded yet are not chosen either */
	let nothingChosen = $derived(selectedIds.size === 0 && !openEnded);

	let selectedLabel = $derived(
		openEnded
			? unticked === 0
				? 'All your chats'
				: `All your chats except ${unticked}`
			: list && maybeUnloaded
				? `${selectedIds.size} selected`
				: `${selectedIds.size} of ${conversations.length} selected`
	);

	let confirmLabel = $derived.by(() => {
		const verb = mode === 'export' ? 'Export' : 'Import';

		if (!openEnded) return `${verb} (${selectedIds.size})`;

		return unticked === 0 ? `${verb} all` : `${verb} all except ${unticked}`;
	});

	let searchTimer: ReturnType<typeof setTimeout> | undefined;

	function typed(text: string) {
		if (!onSearch) return;

		if (text.trim() !== '') searched = true;

		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => onSearch(text), 250);
	}

	// with a paged list the store did the search; otherwise the loaded rows are filtered here
	let filteredConversations = $derived(
		onSearch
			? conversations
			: conversations.filter((conv) => {
					const name = conv.name || 'Untitled conversation';

					return name.toLowerCase().includes(searchQuery.toLowerCase());
				})
	);

	let orderedIds = $derived(filteredConversations.map((c) => c.id));

	let allSelected = $derived(
		filteredConversations.length > 0 &&
			filteredConversations.every((conv) => selectedIds.has(conv.id))
	);

	let someSelected = $derived(
		filteredConversations.some((conv) => selectedIds.has(conv.id)) && !allSelected
	);

	const marquee = useMarqueeSelection({
		enabled: () => isOpen,
		orderedIds: () => orderedIds,
		selectedIds: () => selectedIds
	});

	function toggleAll() {
		const newSet = new SvelteSet(selectedIds);

		rest = restAfterToggleAll(rest, !allSelected, searchQuery !== '');

		if (allSelected) {
			filteredConversations.forEach((conv) => newSet.delete(conv.id));
		} else {
			filteredConversations.forEach((conv) => newSet.add(conv.id));
		}

		selectedIds = newSet;
	}

	async function handleConfirm() {
		failure = '';

		// chats not loaded yet are chosen too: read them once now, so an export is never cut to the pages on screen
		if (rest && maybeUnloaded && loadRest) {
			confirming = true;

			try {
				onConfirm(chosen(known, selectedIds, true, await loadRest()));
			} catch (error) {
				failure =
					error instanceof Error ? error.message : 'The chats could not be read. Try again.';
			} finally {
				confirming = false;
			}

			return;
		}

		onConfirm(chosen(known, selectedIds, false, null));
	}

	function handleCancel() {
		selectedIds = getInitialSelectedIds();
		rest = true;
		searchQuery = '';
		marquee.reset();

		onCancel();
	}

	export function reset() {
		selectedIds = getInitialSelectedIds();
		known = new Map();
		newlyShown(known, conversations);
		rest = true;
		searched = false;
		failure = '';
		searchQuery = '';
		marquee.reset();
	}
</script>

<div class="space-y-4">
	<SearchInput bind:value={searchQuery} onInput={typed} placeholder="Search conversations..." />

	<div class="flex items-center justify-between text-body-sm text-muted-foreground">
		<span>
			{selectedLabel}
			{#if searchQuery && !onSearch}
				({filteredConversations.length} shown)
			{/if}
		</span>
	</div>

	<div class="overflow-hidden rounded-md border">
		<ScrollArea class="h-100">
			<table class="w-full">
				<thead class="sticky top-0 z-10 bg-muted">
					<tr class="border-b">
						<th class="w-12 p-3 text-left">
							<Checkbox
								checked={allSelected}
								indeterminate={someSelected}
								onCheckedChange={toggleAll}
							/>
						</th>

						<th class="p-3 text-left text-label">Conversation Name</th>

						<th class="w-32 p-3 text-left text-label">Messages</th>
					</tr>
				</thead>

				<tbody>
					{#if filteredConversations.length === 0}
						<tr>
							<td class="p-8 text-center text-body-sm text-muted-foreground" colspan="3">
								{#if searchQuery}
									No conversations found matching "{searchQuery}"
								{:else}
									No conversations available
								{/if}
							</td>
						</tr>
					{:else}
						{#each filteredConversations as conv (conv.id)}
							{@const checked = selectedIds.has(conv.id)}
							<tr
								class="cursor-pointer border-b transition-colors hover:bg-muted/50 {checked
									? 'bg-muted/75'
									: ''}"
								{...{ [UI_DATA_ATTRS.CONVERSATION_ROW]: conv.id }}
								onclick={(event) => marquee.rowClick(conv.id, event.shiftKey)}
								onmousedown={(event) => marquee.rowMouseDown(conv.id, event)}
							>
								<td class="p-3">
									<Checkbox
										{checked}
										onclick={(event) => {
											event.preventDefault();
											event.stopPropagation();
											marquee.rowClick(conv.id, event.shiftKey);
										}}
									/>
								</td>

								<td class="p-3 text-body-sm">
									<div class="max-w-68 truncate" title={conv.name || 'Untitled conversation'}>
										{conv.name || 'Untitled conversation'}
									</div>
								</td>

								<td class="p-3 text-body-sm text-muted-foreground">
									{messageCountMap.get(conv.id) ?? '–'}
								</td>
							</tr>
						{/each}
					{/if}
				</tbody>
			</table>

			{#if list}
				<InfiniteSentinel {list} rowClass="h-10" rows={2} testid="export-picker" />
			{/if}
		</ScrollArea>
	</div>

	{#if failure}
		<p class="text-body-sm text-destructive" role="alert">{failure}</p>
	{/if}

	<div class="flex justify-end gap-2">
		<Button class="max-md:h-[44px]" onclick={handleCancel} variant="outline">Cancel</Button>

		<Button
			class="max-md:h-[44px]"
			disabled={nothingChosen || confirming}
			onclick={handleConfirm}
		>
			{confirmLabel}
		</Button>
	</div>
</div>
