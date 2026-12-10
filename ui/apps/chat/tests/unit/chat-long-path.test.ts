// C-106 review: the window is for DRAWING. Everything that builds what the model reads, or what is stored for good, must use the
// chat's whole current branch. A 120-message chat is opened the way the app does (the newest 50), then acted on.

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

import { ChatService } from '#lib/services/chat.service.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import type { DatabaseMessage } from '#lib/types/database.js';

async function open(): Promise<void> {
	expect(await conversationsStore.loadConversation('long')).toBe(true);
}

beforeEach(() => {
	db.messages.clear();
	vi.restoreAllMocks();
	chatStore.setChatLoading('long', false); // a mocked send never ends its turn
});

describe('the whole branch, not the window', () => {
	it('the window is only the newest page, and activePath is the whole branch with the system prompt first', async () => {
		db.seed(120, { system: true });
		await open();

		expect(conversationsStore.activeMessages).toHaveLength(50);

		const path = await conversationsStore.activePath();

		expect(path).toHaveLength(121);
		expect(path[0].id).toBe('sys');
		expect(path.at(-1)?.id).toBe('m0120');
	});

	it('activePath uses the live copy of a message the window holds (a streaming reply is not in the database yet)', async () => {
		db.seed(120, { system: true });
		await open();

		const index = conversationsStore.findMessageIndex('m0120');

		conversationsStore.updateMessageAtIndex(index, { content: 'live words' });

		expect((await conversationsStore.activePath()).at(-1)?.content).toBe('live words');
	});

	it('a chat that is all in the window needs no read of the database', async () => {
		db.seed(10);
		await open();

		const reads = vi.spyOn(db.service, 'getConversationMessages');

		expect(await conversationsStore.activePath()).toHaveLength(10);
		expect(reads).not.toHaveBeenCalled();
	});

	it('SEND: the request holds the whole branch, system prompt first', async () => {
		db.seed(120, { system: true });
		await open();

		const stream = vi.spyOn(chatStore, 'streamChatCompletion').mockResolvedValue();

		await chatStore.sendMessage('one more');

		expect(stream).toHaveBeenCalledOnce();

		const sent = stream.mock.calls[0][0] as DatabaseMessage[];

		expect(sent).toHaveLength(122); // system + 120 + the new user message (the new reply is left out)
		expect(sent[0].id).toBe('sys');
		expect(sent.at(-1)?.content).toBe('one more');
	});

	it('SEND: a summary above the window still cuts the request', async () => {
		db.seed(120, { compactionAt: 30, system: true });
		await open();

		const stream = vi.spyOn(chatStore, 'streamChatCompletion').mockResolvedValue();

		await chatStore.sendMessage('after the summary');

		const sent = stream.mock.calls[0][0] as DatabaseMessage[];

		expect(sent.some((m) => m.type === 'compaction')).toBe(true);
	});

	it('SEND: the whole branch is read once per send when nothing needs compacting, not once per step (C-243)', async () => {
		db.seed(120, { system: true });
		await open();

		const stream = vi.spyOn(chatStore, 'streamChatCompletion').mockResolvedValue();
		const reads = vi.spyOn(db.service, 'getConversationMessages');

		await chatStore.sendMessage('one more');

		expect(stream).toHaveBeenCalledOnce();
		expect(reads.mock.calls.length).toBe(1);
	});

	it('COMPACT: the summary is made from the last summary onward and carries the earlier notes', async () => {
		db.seed(120, { compactionAt: 30, system: true });
		await open();

		const summarize = vi
			.spyOn(
				chatStore as unknown as { summarizeIntoNode: () => Promise<void> },
				'summarizeIntoNode'
			)
			.mockResolvedValue();

		await chatStore.compactConversation();

		expect(summarize).toHaveBeenCalledOnce();

		const [convId, node, source] = summarize.mock.calls[0] as unknown as [
			string,
			DatabaseMessage,
			DatabaseMessage[]
		];

		expect(source.some((m) => m.type === 'compaction')).toBe(true); // the last summary is above the window and still the start
		expect(source.some((m) => m.id === 'm0005')).toBe(false); // what it already summarized is not summarized again
		expect(source.length).toBeGreaterThan(80);

		// the new node is the leaf; the notes it starts from are the earlier summary, which is above the window too
		const access = chatStore as unknown as {
			startingNotes(id: string, n: DatabaseMessage): Promise<string | null>;
		};

		expect(await access.startingNotes(convId, node)).toBe('SUMMARY of everything before');
	});

	it('ADD A SYSTEM PROMPT to a long chat: one chain under the root, the first question hangs under the prompt', async () => {
		db.seed(120);
		await open();

		await chatStore.addSystemPrompt();

		const root = db.messages.get('root');
		const prompt = [...db.messages.values()].find(
			(m) => m.role === 'system' && m.type === 'system'
		);

		expect(prompt).toBeDefined();
		expect(root?.children).toEqual([prompt?.id]);
		expect(prompt?.children).toEqual(['m0001']);
		expect(db.messages.get('m0001')?.parent).toBe(prompt?.id);
	});

	it('REMOVE the system prompt of a long chat, even when it sits above the window', async () => {
		db.seed(120, { system: true });
		await open();

		expect(conversationsStore.systemMessage?.id).toBe('sys');

		await chatStore.removeSystemPrompt();

		expect(db.messages.has('sys')).toBe(false);
	});

	it('CONTINUE: the model reads the whole branch up to the message', async () => {
		db.seed(120, { system: true });
		await open();

		const sent = vi.spyOn(ChatService, 'sendMessage').mockResolvedValue();

		await chatStore.continueAssistantMessage('m0120');

		const context = sent.mock.calls[0][0] as DatabaseMessage[];

		expect(context[0].id).toBe('sys');
		expect(context).toHaveLength(121);
	});
});
