// C-243 (5): what counts the chat (the Context tab, the compact button, a summary's "before" size) sees the whole branch, not just the window.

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

import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';

const ids = () => conversationsStore.branchForCounts.map((m) => m.id);

async function settle(): Promise<void> {
	await conversationsStore.branchAboveReady();
}

beforeEach(() => {
	db.messages.clear();
});

describe('the whole branch for counting', () => {
	it('holds the messages above the window too, once they are read', async () => {
		db.seed(120, { system: true });
		await conversationsStore.loadConversation('long');
		await settle();

		expect(conversationsStore.activeMessages).toHaveLength(50);
		expect(ids()).toHaveLength(121);
		expect(ids()[0]).toBe('sys');
		expect(ids().at(-1)).toBe('m0120');
	});

	it('does not repeat messages when an older page is scrolled in', async () => {
		db.seed(120, { system: true });
		await conversationsStore.loadConversation('long');
		await settle();
		await conversationsStore.paging.loadOlder();

		expect(conversationsStore.activeMessages.length).toBeGreaterThan(50);
		expect(new Set(ids()).size).toBe(ids().length);
		expect(ids()).toHaveLength(121);
	});

	it('follows a new message at the end', async () => {
		db.seed(120, { system: true });
		await conversationsStore.loadConversation('long');
		await settle();
		conversationsStore.addMessageToActive({
			children: [],
			content: 'x',
			convId: 'long',
			id: 'new1',
			parent: 'm0120',
			role: 'user',
			timestamp: 1,
			type: 'user'
		} as never);

		expect(ids()).toHaveLength(122);
	});

	it('a short chat is just the window, with no read of the database', async () => {
		db.seed(10);
		const reads = vi.spyOn(db.service, 'getConversationMessages');

		await conversationsStore.loadConversation('long');
		await settle();

		expect(ids()).toHaveLength(10);
		expect(reads).not.toHaveBeenCalled();
	});

	it('another chat opened drops the old chat\'s older messages', async () => {
		db.seed(120, { system: true });
		await conversationsStore.loadConversation('long');
		await settle();
		db.messages.clear();
		db.seed(10);
		await conversationsStore.loadConversation('long');
		await settle();

		expect(ids()).toHaveLength(10);
	});

	it('canCompact sees a summary that is above the window', async () => {
		db.seed(120, { compactionAt: 30, system: true });
		await conversationsStore.loadConversation('long');
		await settle();

		expect(ids().some((id) => db.messages.get(id)?.type === 'compaction')).toBe(true);
		expect(
			conversationsStore.activeMessages.some((m) => m.type === 'compaction')
		).toBe(false);
	});
});
