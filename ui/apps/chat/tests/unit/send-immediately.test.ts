// C-501 "Send immediately" on a queued message: it stops the running turn and sends the queued message right away.
// Through the real chat store, with the server stream (ChatService.sendMessage) as the seam. The mock behaves like the real
// stream on an abort: it returns without calling onComplete or onError (chat.service.ts: `if (abortSignal?.aborted) return`).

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
vi.mock('#lib/services/folder-guard.ts', async (original) => ({
	...(await original<object>()),
	checkToolCall: async () => ({
		blocked: [],
		canRemember: false,
		folder: '/work',
		folderStatus: 'ok',
		paths: [],
		reason: '',
		verdict: 'allow'
	})
}));
vi.mock('#lib/services/chat-folder.ts', () => ({ chatFolderFor: async () => null }));

import { ToolSource } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { ToolsService } from '#lib/services/tools.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { agenticMode } from '#lib/stores/agentic-mode.svelte.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { permissionsStore } from '#lib/stores/permissions.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';

const CONV = 'long';

type Options = {
	onToolCallChunk?: (serialized: string) => void;
	onChunk?: (chunk: string) => void;
};

const settle = async () => {
	for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
};

// the first request waits for its abort and then returns quietly, like the real stream; later requests answer at once
function streamThatStopsQuietly(first: (options: Options) => void | Promise<void> = () => {}) {
	let calls = 0;

	return vi
		.spyOn(ChatService, 'sendMessage')
		.mockImplementation(async (_m, options, _c, signal) => {
			calls++;

			if (calls > 1) {
				(options as Options).onChunk?.('ok');

				return;
			}

			await first(options as Options);
			await new Promise<void>((resolve) => {
				if (signal?.aborted) return resolve();

				signal?.addEventListener('abort', () => resolve());
			});
		});
}

const userTexts = () =>
	[...db.messages.values()].filter((m) => m.role === 'user').map((m) => m.content);

beforeEach(async () => {
	db.messages.clear();
	vi.restoreAllMocks();
	vi.spyOn(console, 'log').mockImplementation(() => {});
	chatStore.setChatLoading(CONV, false);
	chatStore.clearChatStreaming(CONV);
	chatStore.clearPendingMessage(CONV);
	agenticStore.clearSession(CONV);
	db.seed(2, { system: true });
	expect(await conversationsStore.loadConversation(CONV)).toBe(true);
});

describe('Send immediately', () => {
	it('while the reply streams (plain chat): the turn stops and the queued message is sent', async () => {
		vi.spyOn(agenticMode, 'enabled', 'get').mockReturnValue(false);
		const send = streamThatStopsQuietly((o) => o.onChunk?.('partial reply'));
		const first = chatStore.sendMessage('first');

		await settle();
		await chatStore.sendMessage('queued one');
		expect(chatStore.getPendingMessageContent(CONV)).toBe('queued one');

		await chatStore.abortCurrentFlow(CONV);
		await first;
		await settle();

		expect(send).toHaveBeenCalledTimes(2);
		expect(chatStore.hasPendingMessage(CONV)).toBe(false);
		expect(userTexts()).toContain('queued one');
	});

	describe('in an agentic chat', () => {
		beforeEach(() => {
			vi.spyOn(agenticMode, 'enabled', 'get').mockReturnValue(true);
			vi.spyOn(toolsStore, 'fetchServerTools').mockResolvedValue();
			vi.spyOn(toolsStore, 'getToolServerLabel').mockReturnValue('Server');
			vi.spyOn(toolsStore, 'getPermissionKey').mockReturnValue('tool-key');
			vi.spyOn(permissionsStore, 'hasTool').mockReturnValue(true);
			vi.spyOn(toolsStore, 'getToolSource').mockReturnValue(ToolSource.SERVER);
			vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue([
				{ function: { name: 'slow', parameters: {} }, type: 'function' }
			]);
		});

		it('while the reply streams: the queued message is sent', async () => {
			const send = streamThatStopsQuietly((o) => o.onChunk?.('partial reply'));
			const first = chatStore.sendMessage('first');

			await settle();
			await chatStore.sendMessage('queued two');
			expect(agenticStore.hasPendingSteeringMessage(CONV)).toBe(true);

			await chatStore.abortCurrentFlow(CONV);
			await first;
			await settle();

			expect(send).toHaveBeenCalledTimes(2);
			expect(userTexts()).toContain('queued two');
			expect(agenticStore.hasPendingSteeringMessage(CONV)).toBe(false);
		});

		it('while a tool call runs: the queued message is sent', async () => {
			const executing = vi
				.spyOn(ToolsService, 'executeTool')
				.mockImplementation(() => new Promise(() => {}));
			const calls = JSON.stringify([{ function: { arguments: '{}', name: 'slow' }, id: 'c0' }]);

			let n = 0;

			const sent = vi.spyOn(ChatService, 'sendMessage').mockImplementation(async (_m, options) => {
				n++;

				if (n === 1) (options as Options).onToolCallChunk?.(calls);
				else (options as Options).onChunk?.('ok');
			});
			const first = chatStore.sendMessage('first');

			for (let i = 0; i < 100 && !executing.mock.calls.length; i++)
				await new Promise<void>((r) => setTimeout(r, 20));
			expect(executing).toHaveBeenCalled();
			await chatStore.sendMessage('queued three');
			expect(agenticStore.hasPendingSteeringMessage(CONV)).toBe(true);

			await chatStore.abortCurrentFlow(CONV);
			await first;
			await settle();

			expect(sent).toHaveBeenCalledTimes(2);
			expect(userTexts()).toContain('queued three');
		});
	});
});
