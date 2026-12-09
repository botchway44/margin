// The Search dialog and the phone's Search page share ONE search state (hooks/conversation-search.svelte.ts):
// Chats = names only (scope=name), In messages = the ranked word index (group=chat, hl=1), one page at a time.
import { ConversationSearch } from '#lib/hooks/conversation-search.svelte.ts';
import { SNIPPET_MARK_END, SNIPPET_MARK_START } from '#lib/utils/conversation-search.ts';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const marked = `a ${SNIPPET_MARK_START}word${SNIPPET_MARK_END} b`;
let urls: URL[] = [];
let failContent = false;
const chat = (id: string, extra: object = {}) => ({ id, lastModified: 1, name: `Chat ${id}`, ...extra });
const chats: Record<string, object> = { a: { ...chat('a'), name: 'The word a' }, b: chat('b'), old: chat('old', { archived: true }), run: chat('run', { scheduledRun: { jobId: 'j', runId: 'r' } }) };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });

beforeEach(() => {
	urls = [];
	failContent = false;
	vi.useFakeTimers();
	vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

		urls.push(url);

		if (url.pathname === '/api/search/messages') {
			if (failContent) return json({ error: 'nope' }, 500);

			const next = Boolean(url.searchParams.get('cursor'));

			return json({
				hasMore: !next,
				items: next
					? [{ convId: 'b', id: 'b-1', kind: 'message', snippet: marked }]
					: [{ convId: 'a', id: 'a-1', kind: 'message', snippet: marked }, { convId: 'old', id: 'o-1', kind: 'message', snippet: marked }],
				nextCursor: next ? null : 'p2'
			});
		}

		if (url.pathname === '/api/conversations') return json({ hasMore: false, items: [chats.a], nextCursor: null });

		if (url.pathname === '/api/conversations/get') return json((JSON.parse(String(init?.body)).ids as string[]).map((id) => chats[id] ?? null));

		return json({}, 500);
	}));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const make = () => new ConversationSearch({ canRun: () => true, getQuery: () => 'word', togglePin: async () => true });

describe('ConversationSearch', () => {
	it('asks names alone for Chats and the ranked index for In messages, and lists a chat once', async () => {
		const search = make();

		search.track('word');
		await vi.advanceTimersByTimeAsync(600);
		expect(urls.find((u) => u.pathname === '/api/conversations')?.searchParams.get('scope')).toBe('name');
		expect(Object.fromEntries(urls.find((u) => u.pathname === '/api/search/messages')!.searchParams)).toMatchObject({ group: 'chat', hl: '1', kind: 'message', q: 'word' });
		expect(search.chats.map((c) => c.id)).toEqual(['a']);
		// 'a' is already in Chats by its name and is not listed again; the archived 'old' waits behind the archive toggle;
		// the short first page runs on into the next one, so 'b' is here too
		expect(search.messages.map((m) => m.conversation.id)).toEqual(['b']);
		expect(search.messages[0].snippet.some((p) => p.hit)).toBe(true);
		expect(search.archived.map((c) => c.id)).toEqual(['old']);
		expect(search.messagesMore.hasMore).toBe(false);
	});

	it('keeps a failed first page as an error the person can retry, not as an empty answer', async () => {
		const search = make();

		failContent = true;
		search.track('word');
		await vi.advanceTimersByTimeAsync(600);
		expect(search.messagesMore.error).toBeTruthy();
		expect(search.messagesMore.hasMore).toBe(true);
		failContent = false;
		await search.messagesMore.loadMore();
		expect(search.messagesMore.error).toBeNull();
		expect(search.messages.map((m) => m.conversation.id)).toEqual(['b']);
	});

	it('clears everything when the query goes empty', async () => {
		const search = make();

		search.track('word');
		await vi.advanceTimersByTimeAsync(600);
		search.clear();
		expect(search.chats).toEqual([]);
		expect(search.messagesMore.hasMore).toBe(false);
	});

	it('remembers a pin made from a result until the list is read again', async () => {
		const search = make();
		const a = { ...chat('a'), pinned: false } as Parameters<ConversationSearch['isPinned']>[0];

		expect(search.isPinned(a)).toBe(false);
		await search.togglePin('a');
		expect(search.isPinned(a)).toBe(true);
	});
});

describe('one path for every search surface', () => {
	const read = (p: string) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');

	it.each(['lib/components/app/dialogs/DialogSearch.svelte', 'routes/search/+page.svelte'])('%s uses the shared state and never asks the store for chats itself', (file) => {
		const text = read(file);

		expect(text).toContain('new ConversationSearch(');
		expect(text).toContain('SearchSectionHeader');
		expect(text).toContain('SearchArchivedToggle');
		expect(text).not.toMatch(/getConversationsPage|ConversationContentSearch\(/);
	});

	it('the dialog row and the phone row draw the snippet and the pin with the same pieces', () => {
		expect(read('lib/components/app/dialogs/DialogSearch.svelte')).toMatch(/<SearchSnippet[\s\S]*<SearchPinToggle/);
		expect(read('routes/search/+page.svelte')).toContain('<SearchChatRow');
		expect(read('lib/components/app/search/SearchChatRow.svelte')).toMatch(/<SearchSnippet[\s\S]*<SearchPinToggle/);
	});

	it('the phone page has no chat-list q= path left', () => {
		expect(read('routes/search/+page.svelte')).not.toMatch(/\bq:\s/);
		expect(read('routes/search/+page.svelte')).not.toContain('SidebarNavigationSearchResults');
	});
});
