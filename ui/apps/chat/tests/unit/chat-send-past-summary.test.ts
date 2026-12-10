// C-244 (Opus review of #106's paging): a send in a long chat whose last summary sits ABOVE the window. What reaches the model is the
// system prompt, the summary, what came after it, and the new message; nothing the summary already covers. Kept apart from
// chat-long-path.test.ts because the real stream runs here (ChatService.sendMessage is the seam) and would leak into its neighbours.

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

beforeEach(() => {
	db.messages.clear();
	vi.restoreAllMocks();
	chatStore.setChatLoading('long', false);
});

describe('send past a summary above the window', () => {
	it('the model request is system prompt, summary, what came after it, and the new message', async () => {
		db.seed(120, { compactionAt: 30, system: true });
		expect(await conversationsStore.loadConversation('long')).toBe(true);

		const sent = vi.spyOn(ChatService, 'sendMessage').mockResolvedValue();

		await chatStore.sendMessage('after the summary');

		expect(sent).toHaveBeenCalled();

		const request = sent.mock.calls[0][0];
		const ids = request.map((m) => m.id);

		expect(request[0].role).toBe('system');
		expect(request[1].type).toBe('compaction');
		expect(ids).not.toContain('m0005'); // summarized away
		expect(ids).toContain('m0060'); // above the window, after the summary
		expect(request.at(-1)?.content).toBe('after the summary');
	});
});
