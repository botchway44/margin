/**
 * ConversationSearch - the ONE chat search, shared by the Search dialog (Cmd+K) and the phone's Search page.
 *
 * Two sections, each asked of the chat store a page at a time once typing settles:
 *  - Chats: names only (`GET /api/conversations?q=&scope=name`), so words inside chats cannot crowd the names out
 *  - In messages: the ranked word index (`GET /api/search/messages?group=chat&hl=1`, SQLite FTS5), one row per chat,
 *    best first, with the matched words marked in a snippet (see services/conversation-search.service.ts)
 * A filed-away chat rests behind `archived` (the surfaces offer it with a toggle); a chat found by its name is not
 * listed again under In messages. The surfaces only draw this state; they never ask the store for chats themselves.
 */

import { CONVERSATION_SEARCH_CONTENT_DEBOUNCE_MS, CONVERSATION_SEARCH_CONTENT_LIMIT, CONVERSATION_SEARCH_MATCH_LIMIT, CONVERSATION_SEARCH_TITLE_DEBOUNCE_MS } from '#lib/constants/conversation-search.constants.ts';
import { useDebouncedSearch } from '#lib/hooks/use-debounced-search.svelte.ts';
import { type ConversationContentMatch, ConversationContentSearch } from '#lib/services/conversation-search.service.ts';
import { DatabaseService } from '#lib/services/database.service.ts';
import { describeError } from '#lib/services/store-error.ts';
import type { DatabaseConversation } from '#lib/types/database.js';
import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
import { SvelteMap } from 'svelte/reactivity';

/** What the end of a section needs to load its next page (see InfiniteSentinel). */
export interface PagedResults {
	error: string | null;
	hasMore: boolean;
	items: unknown[];
	loadMore: () => Promise<void>;
	loadingMore: boolean;
}

export interface ConversationSearchOptions {
	/** Fire-time guard: a search scheduled before the surface closed is dropped. */
	canRun: () => boolean;
	/** The live text in the search box. */
	getQuery: () => string;
	/** Pins or unpins a chat; answers whether it is pinned now. */
	togglePin: (id: string) => Promise<boolean>;
}

export class ConversationSearch {
	readonly messagesMore: PagedResults;

	/** Whether the filed-away chats a query matched are listed. */
	showArchived = $state(false);

	private readonly contentSearch: ReturnType<typeof useDebouncedSearch>;
	private done = $state(true);
	private error = $state<string | null>(null);

	private loadingMore = $state(false);
	private matches = $state.raw<ConversationContentMatch[]>([]);
	/** What a pin or unpin here just made of a chat, until the list is read again: a found chat may be older than the ones the store holds. */
	private readonly pinNow = new SvelteMap<string, boolean>();
	private scan: ConversationContentSearch | null = null;
	private readonly titleList = new InfiniteList<DatabaseConversation>(
		(cursor) =>
			DatabaseService.getConversationsPage({
				cursor,
				limit: CONVERSATION_SEARCH_MATCH_LIMIT,
				q: this.titleTerm,
				runs: false,
				scope: 'name'
			}),
		(conversation) => conversation.id,
		(conversation) => conversation.lastModified
	);
	private readonly titleSearch: ReturnType<typeof useDebouncedSearch>;

	// getters, not $derived fields: a field initializer runs before the constructor has stored `opts`; reads stay reactive

	private titleTerm = '';

	/** Filed-away chats the query met by name or by message, once each. */
	get archived(): DatabaseConversation[] {
		if (!this.opts.getQuery().trim()) return [];

		const byId = new SvelteMap<string, DatabaseConversation>();

		for (const conversation of this.titleMatches) if (conversation.archived) byId.set(conversation.id, conversation);

		for (const { conversation } of this.matches) if (conversation.archived && !byId.has(conversation.id)) byId.set(conversation.id, conversation);

		return [...byId.values()];
	}

	/** The archive folds itself away once its chats stop matching. */
	get archivedShown(): boolean {
		return this.showArchived && this.archived.length > 0;
	}

	/** The Chats section: by name, not filed away. */
	get chats(): DatabaseConversation[] {
		return this.titleMatches.filter((conversation) => !conversation.archived);
	}

	/** A search is waiting or on its way. */
	get chatsLoading(): boolean {
		return this.titleSearch.isSearching;
	}

	/** Chats section paging: the end of the list asks the store for the next page of names. */
	get chatsMore(): PagedResults {
		return this.titleList;
	}

	/** The In messages section: found by what was said in them, not filed away, not already listed by name. */
	get messages(): ConversationContentMatch[] {
		if (!this.opts.getQuery().trim()) return [];

		const named = new Set(this.titleMatches.map((conversation) => conversation.id));

		return this.matches.filter(({ conversation }) => !conversation.archived && !named.has(conversation.id));
	}

	get messagesLoading(): boolean {
		return this.contentSearch.isSearching;
	}

	/** Chats whose name holds the words, as the store answered; a row of an older answer is dropped by the live text. */
	get titleMatches(): DatabaseConversation[] {
		const needle = this.opts.getQuery().trim().toLowerCase();

		return needle ? this.titleList.items.filter((conversation) => conversation.name.toLowerCase().includes(needle)) : [];
	}

	/** Stops both searches and empties what they found. */
	clear(): void {
		this.titleSearch.cancel();
		this.contentSearch.cancel();
		this.matches = [];
		this.scan = null;
		this.done = true;
		this.error = null;
		this.titleTerm = '';
		this.titleList.items = [];
		this.titleList.hasMore = false;
		this.titleList.error = null;
	}

	constructor(private readonly opts: ConversationSearchOptions) {
		this.titleSearch = useDebouncedSearch({
			canRun: opts.canRun,
			debounceMs: CONVERSATION_SEARCH_TITLE_DEBOUNCE_MS,
			getQuery: () => opts.getQuery().trim(),
			run: async (term, _signal, isCurrent) => {
				this.titleTerm = term;
				await this.titleList.loadFirst();

				if (!isCurrent()) return;
			}
		});

		this.contentSearch = useDebouncedSearch({
			canRun: opts.canRun,
			debounceMs: CONVERSATION_SEARCH_CONTENT_DEBOUNCE_MS,
			getQuery: () => opts.getQuery().trim(),
			run: async (term, _signal, isCurrent) => {
				const scan = new ConversationContentSearch(term);

				try {
					const found = await scan.more(CONVERSATION_SEARCH_CONTENT_LIMIT, isCurrent);

					if (!isCurrent()) return;

					this.scan = scan;
					this.matches = found;
					this.done = scan.done;
					this.error = null;
				} catch (error) {
					if (!isCurrent()) return;

					// kept as a section that says why and can be asked again, never shown as "no results"
					this.scan = scan;
					this.matches = [];
					this.done = false;
					this.error = describeError(error);
				}
			}
		});

		const self = this;

		this.messagesMore = {
			get error() {
				return self.error;
			},
			get hasMore() {
				return !self.done;
			},
			get items() {
				return self.matches;
			},
			get loadingMore() {
				return self.loadingMore;
			},
			loadMore: () => this.loadMoreMessages()
		};
	}

	isPinned(conversation: DatabaseConversation): boolean {
		return this.pinNow.get(conversation.id) ?? conversation.pinned ?? false;
	}

	async togglePin(id: string): Promise<void> {
		this.pinNow.set(id, await this.opts.togglePin(id));
	}

	/** Starts both searches for `term` (they wait for typing to settle). */
	track(term: string): void {
		this.titleSearch.setLoading(true);
		this.titleSearch.run(term);
		this.contentSearch.setLoading(true);
		this.contentSearch.run(term);
	}

	private async loadMoreMessages(): Promise<void> {
		const scan = this.scan;

		if (!scan || this.loadingMore || scan.done) return;

		this.loadingMore = true;
		this.error = null;

		try {
			const more = await scan.more(CONVERSATION_SEARCH_CONTENT_LIMIT);

			if (scan === this.scan) {
				this.matches = [...this.matches, ...more];
				this.done = scan.done;
			}
		} catch (error) {
			this.error = describeError(error);
		} finally {
			this.loadingMore = false;
		}
	}
}
