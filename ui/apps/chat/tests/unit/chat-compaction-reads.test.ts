// C-243 (3): a compaction of a long chat reads the whole branch from the database far less than once per step (this counts the reads the test sees; an instrumented compaction makes 3 to 4 before the pre-encode and size stamp, about 7 before the change).

import { FakeChatDb } from './helpers/fake-chat-db';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = new FakeChatDb();

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: new Proxy(
		{},
		{ get: (_t, name: string) => (db.service as Record<string, unknown>)[name] }
	)
}));
vi.mock('#lib/services/chat-path.service.ts', () => ({
	CHAT_PAGE_SIZE: 50,
	fetchPathPage: (conv: string, request: object) => db.fetchPage(conv, request)
}));
vi.mock('#lib/services/summary.ts', () => ({
	SummaryError: class SummaryError extends Error {},
	summarizeViaStore: async () => ({ model: 'writer', summary: 'THE SUMMARY' })
}));
vi.mock('#lib/services/summary-limit.ts', () => ({ summaryInputLimit: async () => Infinity }));
vi.mock('#lib/services/episodes.ts', async (original) => ({
	...(await original<object>()),
	saveEpisode: async () => ({})
}));
vi.mock('#lib/services/episode-merge.ts', () => ({
	mergedEarlierNotes: async () => null,
	requestMerge: async () => {}
}));

import { ChatService } from '#lib/services/chat.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { serverStore } from '#lib/stores/llama-server.svelte.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';

beforeEach(async () => {
	db.messages.clear();
	vi.restoreAllMocks();
	vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(ChatService, 'normalizeMessagesForApi').mockImplementation(async (m) => m as never);
	vi.spyOn(agenticStore, 'requestFor').mockResolvedValue({ messages: [] } as never);
	chatStore.setChatLoading('long', false);
});

describe('compacting a long chat', () => {
	it('reads the whole branch at most twice (before it, and once to size the result), not once per step', async () => {
		db.seed(120, { system: true });
		expect(await conversationsStore.loadConversation('long')).toBe(true);

		const reads = vi.spyOn(db.service, 'getConversationMessages');

		await chatStore.compactConversation();

		const node = [...db.messages.values()].find((m) => m.type === 'compaction');

		expect(node?.content).toBe('THE SUMMARY'); // it really ran to the end
		expect(reads.mock.calls.length).toBeLessThanOrEqual(2);
	});

	it('a chat that is all in the window needs no read at all (positive control)', async () => {
		db.seed(12, { system: true });
		expect(await conversationsStore.loadConversation('long')).toBe(true);

		const reads = vi.spyOn(db.service, 'getConversationMessages');

		await chatStore.compactConversation().catch(() => {});

		expect(reads).not.toHaveBeenCalled();
	});
});

describe('sending to a long chat with auto-compaction on', () => {
	it('reads the whole branch once: the size check and the request share it', async () => {
		db.seed(120, { system: true });
		expect(await conversationsStore.loadConversation('long')).toBe(true);

		vi.spyOn(serverStore, 'contextSize', 'get').mockReturnValue(1_000_000); // roomy: nothing to compact

		const stream = vi.spyOn(chatStore, 'streamChatCompletion').mockResolvedValue();
		const reads = vi.spyOn(db.service, 'getConversationMessages');

		await chatStore.sendMessage('one more');

		expect(stream).toHaveBeenCalledOnce();
		expect(reads.mock.calls.length).toBe(1);
	});
});

describe('sending when the chat is nearly full (P6 of the #515 review)', () => {
	it('the request carries the compacted branch, not the one read before the compaction', async () => {
		db.seed(120, { system: true });
		expect(await conversationsStore.loadConversation('long')).toBe(true);

		vi.spyOn(serverStore, 'contextSize', 'get').mockReturnValue(1000); // far too small for 120 messages: compact first

		const stream = vi.spyOn(chatStore, 'streamChatCompletion').mockResolvedValue();

		await chatStore.sendMessage('one more');

		const node = [...db.messages.values()].find((m) => m.type === 'compaction');

		expect(node?.content).toBe('THE SUMMARY');
		expect(stream).toHaveBeenCalledOnce();

		const sent = (stream.mock.calls[0][0] as { id: string }[]).map((m) => m.id);

		expect(sent).toContain(node?.id);
	});
});
