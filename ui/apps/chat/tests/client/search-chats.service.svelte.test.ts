// Store side of search_chats: loading, the current-chat filter and the read-only views. These run against the throwaway store (tests/client/helpers).
// Matching and formatting are covered by tests/unit/search-chats.test.ts.

import { MessageRole, MessageType } from '#lib/enums/index.ts';
import { DatabaseService } from '#lib/services/database.service.ts';
import { SearchChatsService } from '#lib/services/search-chats.service.ts';
import type { ExportedConversation } from '#lib/types/database.js';
import { formatLocalIso } from '#lib/utils/formatters.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function makeConversation(
	id: string,
	name: string,
	turns: [MessageRole, string][],
	lastModified: number,
	workspaceId?: string
): ExportedConversation {
	const messages = turns.map(([role, content], i) => ({
		children: i + 1 < turns.length ? [`${id}-m${i + 1}`] : [],
		content,
		convId: id,
		id: `${id}-m${i}`,
		parent: i === 0 ? null : `${id}-m${i - 1}`,
		role,
		timestamp: lastModified + i,
		type: MessageType.TEXT
	}));

	return {
		conv: {
			currNode: messages.at(-1)!.id,
			id,
			lastModified,
			name,
			...(workspaceId ? { workspaceId } : {})
		},
		messages
	} as unknown as ExportedConversation;
}

/** The store gives every chat its own workspace; these chats share the first one's (search_chats looks only inside the asking chat's workspace), and `elsewhere` is in another. */
let shared = '';

beforeEach(async () => {
	await DatabaseService.importConversations([
		makeConversation(
			'paris',
			"let's think about paris",
			[
				[MessageRole.USER, 'plan a weekend in Paris'],
				[MessageRole.ASSISTANT, 'Day 1: Louvre'],
				[MessageRole.USER, 'how much is a metro ticket?'],
				[MessageRole.ASSISTANT, 'About 2 euros.']
			],
			1000
		)
	]);
	shared = (await DatabaseService.getConversation('paris'))?.workspaceId ?? '';
	await DatabaseService.importConversations([
		makeConversation(
			'search',
			'list my chats',
			[
				[MessageRole.USER, 'list my chats'],
				[MessageRole.TOOL, `=> [{"name":"let's think about paris"}]`],
				[MessageRole.ASSISTANT, 'You have two chats.']
			],
			2000,
			shared
		),
		makeConversation(
			'elsewhere',
			'paris in another project',
			[
				[MessageRole.USER, 'secret plan for Paris in another project'],
				[MessageRole.ASSISTANT, 'Noted.']
			],
			3000
		)
	]);
});

afterEach(async () => {
	const conversations = await DatabaseService.getAllConversations();

	await DatabaseService.bulkDeleteConversations(conversations.map((conv) => conv.id));
});

describe('search_chats service', () => {
	it('searches every stored message and hides the current chat', async () => {
		const reply = await SearchChatsService.executeTool(
			{ by_matches: ['%paris%'], limit_messages: 1, message_selection: 'latest' },
			'search'
		);

		expect(reply.isError).toBe(false);
		expect(reply.content).toContain('1 chat(s) matching ["%paris%"]');
		expect(reply.content).toContain('#4 assistant');
		expect(reply.content).toContain('About 2 euros.');
	});

	it('loads chats by id and reports missing ones', async () => {
		const reply = await SearchChatsService.executeTool(
			{ by_conv_ids: ['paris', 'missing'], limit_messages: 1, message_selection: 'earliest' },
			'search'
		);

		expect(reply.content).toContain('not found: missing');
		expect(reply.content).toContain('plan a weekend in Paris');
	});

	it('finds chats with messages in a time range through the timestamp index', async () => {
		const reply = await SearchChatsService.executeTool(
			{ from_timestamp: formatLocalIso(new Date(2000)), limit_messages: 1 },
			'paris'
		);

		expect(reply.content).toContain('1 chat(s) from');
		expect(reply.content).toContain('conv_id: search');
		expect(reply.content).toContain('#1 user');
	});

	it('never finds, lists or reads a chat of another workspace', async () => {
		expect(shared).not.toBe('');
		expect((await DatabaseService.getConversation('elsewhere'))?.workspaceId).not.toBe(shared);

		const word = await SearchChatsService.executeTool({ by_matches: ['%secret plan%'] }, 'paris');
		const everything = await SearchChatsService.executeTool({ limit_messages: 1 }, 'paris');
		const byId = await SearchChatsService.executeTool({ by_conv_ids: ['elsewhere'] }, 'paris');

		for (const reply of [word, everything, byId]) {
			expect(reply.content).not.toContain('conv_id: elsewhere');
			expect(reply.content).not.toContain('Noted.'); // the other chat's reply
		}

		expect(byId.content).toContain('not found: elsewhere'); // the same answer as for a chat that does not exist
		expect(everything.content).toContain('conv_id: search');
		expect(
			(await SearchChatsService.executeTool({ by_matches: ['%secret plan%'] }, 'elsewhere')).content
		).toContain('secret plan');
	});

	it('searches nothing without an asking chat', async () => {
		const reply = await SearchChatsService.executeTool({ by_matches: ['%paris%'] });

		expect(reply.isError).toBe(true);
	});

	it('returns parameter errors to the model', async () => {
		const reply = await SearchChatsService.executeTool({ order_timestamp: 'esc' }, 'paris');

		expect(reply.isError).toBe(true);
		// the error line comes first, then the how-to-use text the tool appends to every parameter error
		expect(reply.content.split('\n')[0]).toBe('Error: order_timestamp must be one of: asc, desc');
		expect(reply.content).toContain('How to use search_chats');
	});

	it('reads through a transaction that refuses writes', async () => {
		await expect(
			DatabaseService.readOnly(({ messages }) => messages.delete('paris-m0'))
		).rejects.toThrow(/ReadOnlyError/);
		expect(await DatabaseService.getConversationMessages('paris')).toHaveLength(4);
	});

	it('sends every store request of a search on the read channel, and none of them writes (C-184)', async () => {
		const real = globalThis.fetch;
		const seen: { method: string; mark: string | null; path: string }[] = [];

		vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
			const url = new URL(input instanceof Request ? input.url : input.toString());

			seen.push({ mark: new Headers(init?.headers).get('x-margin-access'), method: init?.method ?? 'GET', path: url.pathname });

			return real(input, init);
		});

		try {
			await SearchChatsService.executeTool({ by_matches: ['%paris%'] }, 'paris');
			await SearchChatsService.executeTool({ by_conv_ids: ['paris'], limit_messages: 2 }, 'paris');
		} finally {
			vi.restoreAllMocks();
		}

		// the page's own health polling (/health) is not part of the tool
		const store = seen.filter((call) => call.path.startsWith('/api/'));

		expect(store.length).toBeGreaterThan(2);
		expect(store.filter((call) => call.mark !== 'read')).toEqual([]);
		expect(store.filter((call) => call.method !== 'GET' && !/\/(get|query)$/.test(call.path))).toEqual([]);
	});

	it('the store refuses a write that a read-only view is made to send, and the chat is unchanged (C-184)', async () => {
		const failures = await DatabaseService.readOnly(async ({ messages }) => {
			vi.spyOn(messages, 'assertWritable').mockImplementation(() => undefined); // past the page-side fence: only the store can refuse now

			const refused = (attempt: Promise<unknown>) => attempt.then(() => null, (error: unknown) => error);

			return [
				await refused(messages.put({ content: 'changed', convId: 'paris', id: 'paris-m0', parent: null, role: MessageRole.USER, timestamp: 1, type: MessageType.TEXT })),
				await refused(messages.delete('paris-m0'))
			];
		});

		vi.restoreAllMocks();

		expect(failures).toMatchObject([{ status: 403 }, { status: 403 }]);
		expect((await DatabaseService.getConversationMessages('paris')).map((m) => m.content)).toContain('plan a weekend in Paris');
		expect(await DatabaseService.getConversationMessages('paris')).toHaveLength(4);
	});

	it('stops when the run is stopped: an aborted signal reads nothing, and the signal reaches the store request (C-362 / #749)', async () => {
		const stopped = new AbortController();

		stopped.abort();
		await expect(SearchChatsService.executeTool({ by_matches: ['%paris%'] }, 'paris', stopped.signal)).rejects.toMatchObject({ name: 'AbortError' });

		const live = new AbortController();
		const real = globalThis.fetch;
		const signals: (AbortSignal | null | undefined)[] = [];

		globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
			if (String(input).includes('/api/search/messages')) signals.push(init?.signal);

			return real(input, init);
		}) as typeof fetch;

		try {
			await SearchChatsService.executeTool({ by_matches: ['%paris%'] }, 'paris', live.signal);
		} finally {
			globalThis.fetch = real;
		}

		expect(signals.length).toBeGreaterThan(0);
		expect(signals.every((s) => s === live.signal)).toBe(true);
	});
});
