// The search dialog's message search is the store's ranked word index: one request a page, no chat is read to be searched.
import { ConversationContentSearch } from '#lib/services/conversation-search.service.ts';
import { SNIPPET_MARK_END, SNIPPET_MARK_START } from '#lib/utils/conversation-search.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Hit {
	convId: string;
	id: string;
}

const snippet = (word: string) => `before ${SNIPPET_MARK_START}${word}${SNIPPET_MARK_END} after`;
let searchUrls: URL[] = [];
let pages: { hasMore: boolean; items: Hit[]; nextCursor: string | null }[] = [];
let chats: Record<string, object> = {};

function reply(body: unknown): Response {
	return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status: 200 });
}

beforeEach(() => {
	searchUrls = [];
	chats = {
		a: { id: 'a', lastModified: 3, name: 'A' },
		b: { id: 'b', lastModified: 2, name: 'B' },
		run: { id: 'run', lastModified: 1, name: 'Run', scheduledRun: { jobId: 'j', runId: 'r' } },
		c: { id: 'c', lastModified: 0, name: 'C' }
	};
	pages = [
		{ hasMore: true, items: [{ convId: 'a', id: 'a-1' }, { convId: 'run', id: 'run-1' }], nextCursor: 'p2' },
		{ hasMore: false, items: [{ convId: 'a', id: 'a-2' }, { convId: 'b', id: 'b-1' }, { convId: 'gone', id: 'g-1' }], nextCursor: null }
	];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

			if (url.pathname === '/api/search/messages') {
				searchUrls.push(url);
				const page = pages[url.searchParams.get('cursor') ? 1 : 0];

				return reply({ ...page, items: page.items.map((h) => ({ ...h, kind: 'message', snippet: snippet('word') })) });
			}

			if (url.pathname === '/api/conversations/get') {
				const ids: string[] = JSON.parse(String(init?.body)).ids;

				return reply(ids.map((id) => chats[id] ?? null));
			}

			return new Response('unexpected', { status: 500 });
		})
	);
});

afterEach(() => vi.unstubAllGlobals());

describe('ConversationContentSearch', () => {
	it('asks the store once for one row per chat, messages only, with the matches marked', async () => {
		const found = await new ConversationContentSearch('word').more(1);

		expect(searchUrls).toHaveLength(1);
		expect(Object.fromEntries(searchUrls[0].searchParams)).toMatchObject({ group: 'chat', hl: '1', kind: 'message', q: 'word' });
		expect(found.map((m) => [m.conversation.id, m.messageId])).toEqual([['a', 'a-1']]);
		expect(found[0].snippet).toEqual([
			{ hit: false, text: 'before ' },
			{ hit: true, text: 'word' },
			{ hit: false, text: ' after' }
		]);
	});

	it('leaves scheduled-run chats and chats that no longer exist out, and lists a chat once across pages', async () => {
		const search = new ConversationContentSearch('word');
		const found = await search.more(10);

		expect(found.map((m) => m.conversation.id)).toEqual(['a', 'b']);
		expect(searchUrls.map((u) => u.searchParams.get('cursor'))).toEqual([null, 'p2']);
		expect(search.done).toBe(true);
		expect(await search.more(10)).toEqual([]);
		expect(searchUrls).toHaveLength(2);
	});

	it('carries on from its page marker when asked for more', async () => {
		const search = new ConversationContentSearch('word');

		await search.more(1);
		expect(search.done).toBe(false);
		expect((await search.more(1)).map((m) => m.conversation.id)).toEqual(['b']);
	});

	it('drops the answer of a search that is no longer current', async () => {
		expect(await new ConversationContentSearch('word').more(10, () => false)).toEqual([]);
		expect(searchUrls).toHaveLength(0);
	});
});
