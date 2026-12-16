// "Allow removals in this chat" as wired: the agentic loop, the pending-permission gate and the board tools, with only the board's file store replaced.
import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/database.service.ts', () => ({ DatabaseService: {} }));
vi.mock('#lib/utils/cap-img-size.ts', () => ({ capImageDataURLSize: async (url: string) => url }));

const board = vi.hoisted(() => ({ file: '' }));

vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async () => ({ setAside: false, text: board.file }),
	writeBoard: async (_chat: string, text: string) => {
		board.file = text;
	}
}));

import { MessageRole, MessageType, ToolPermissionDecision, ToolSource } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { boardRemovals } from '#lib/stores/board-removals.svelte.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { permissionsStore } from '#lib/stores/permissions.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { AgenticFlowCallbacks } from '#lib/types/agentic.js';
import type { ApiChatMessageData } from '#lib/types/api.js';
import type { SettingsChatServiceOptions } from '#lib/types/index.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
import type { PermissionSetting } from '#lib/utils/connector-permissions.ts';

const CONV = 'conv-board-removals';
const MESSAGES: ApiChatMessageData[] = [{ content: 'hi', role: MessageRole.USER }];

type Turn = (options: SettingsChatServiceOptions) => void;

const message = (id: string): DatabaseMessage => ({ content: '', convId: CONV, id, parent: null, role: MessageRole.ASSISTANT, timestamp: 0, type: MessageType.TEXT });

const call = (args: object, id: string) => JSON.stringify([{ function: { arguments: JSON.stringify(args), name: 'board_remove' }, id }]);

function results() {
	const created: string[] = [];
	const callbacks: AgenticFlowCallbacks = {
		createAssistantMessage: async () => message('a'),
		createToolResultMessage: async (_toolCallId: string, content: string) => {
			created.push(content);

			return message('m');
		},
		onAssistantTurnComplete: async () => {},
		onChunk: () => {},
		onError: () => {},
		onFlowComplete: () => {},
		onReasoningChunk: () => {},
		onToolCallsStreaming: () => {},
		onTurnComplete: () => {},
		updateToolResultMessage: async () => {}
	};

	return { callbacks, text: (n = 0) => created[n] ?? '' };
}

function script(...calls: string[]) {
	const turns: Turn[] = [...calls.map((c): Turn => (o) => o.onToolCallChunk?.(c)), (o) => o.onChunk?.('done')];

	let n = 0;

	vi.spyOn(ChatService, 'sendMessage').mockImplementation(async (_m, options) => {
		turns[n++]?.(options);
	});
}

const level = (value: PermissionSetting) => vi.spyOn(connectorPermissions, 'check').mockResolvedValue(value);
const flow = (callbacks: AgenticFlowCallbacks, conversationId = CONV) => agenticStore.runAgenticFlow({ callbacks, conversationId, messages: MESSAGES });
const pending = (conversationId = CONV) => agenticStore.getPendingPermissionRequest(conversationId);
const liveIds = () => (JSON.parse(board.file) as { elements: { id: string; isDeleted?: boolean }[] }).elements.filter((e) => !e.isDeleted).map((e) => e.id);

beforeEach(() => {
	vi.restoreAllMocks();
	board.file = flowchart;
	agenticStore.clearSession(CONV);
	boardRemovals.keepOnly(null);
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(ChatService, 'normalizeMessagesForApi').mockResolvedValue(MESSAGES);
	vi.spyOn(toolsStore, 'fetchServerTools').mockResolvedValue();
	vi.spyOn(toolsStore, 'getToolServerLabel').mockReturnValue('Whiteboard');
	vi.spyOn(toolsStore, 'getPermissionKey').mockReturnValue('tool-key');
	vi.spyOn(toolsStore, 'getToolSource').mockReturnValue(ToolSource.BROWSER);
	vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue([{ function: { name: 'board_remove', parameters: {} }, type: 'function' }]);
	vi.spyOn(toolsStore, 'permissionTarget').mockReturnValue({ source: 'board', tool: 'board_remove', unknown: 'changes' });
	vi.spyOn(permissionsStore, 'hasTool').mockReturnValue(true);
});

describe('Allow removals in this chat, as wired', () => {
	it('the first removal shows a card with the button; answering it removes only what it listed; the second removal in the chat runs with no card', async () => {
		level('ask');
		script(call({ ids: ['s1'] }, 'c1'), call({ ids: ['s2'] }, 'c2'));

		const { callbacks } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()?.offersRemovals).toBe(true));
		expect(pending()?.managed).toBe(true);
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_REMOVALS_CHAT);
		await done;

		expect(boardRemovals.allowed(CONV)).toBe(true); // keyed on the calling chat
		expect(liveIds()).not.toContain('s1');
		expect(liveIds()).not.toContain('s2'); // c2 ran and no second card ever showed (the flow finished without another resolve)
		expect(pending()).toBeNull();
	});

	it('another chat still asks, and it is not offered a grant it did not give', async () => {
		level('ask');
		boardRemovals.allow(CONV);
		script(call({ ids: ['s1'] }, 'c1'));

		const done = flow(results().callbacks, 'conv-other');

		await vi.waitFor(() => expect(pending('conv-other')?.offersRemovals).toBe(true));
		agenticStore.resolvePermission('conv-other', ToolPermissionDecision.DENY);
		await done;

		expect(liveIds()).toContain('s1');
	});

	it('the person answering Allow once sets no grant, and a card without the button cannot grant it', async () => {
		level('ask');
		script(call({ ids: ['s1'] }, 'c1'));

		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ONCE);
		await done;

		expect(boardRemovals.allowed(CONV)).toBe(false);
	});

	it('Blocked: refused with no card, and nothing is removed even with the grant on', async () => {
		level('blocked');
		boardRemovals.allow(CONV);
		script(call({ clear: true }, 'c1'));

		const before = liveIds().length;

		const { callbacks, text } = results();

		await flow(callbacks);

		expect(pending()).toBeNull();
		expect(liveIds().length).toBe(before);
		expect(text()).not.toBe('');
	});

	it('a deleted chat loses the grant', () => {
		boardRemovals.allow(CONV);
		agenticStore.clearSession(CONV);

		expect(boardRemovals.allowed(CONV)).toBe(false);
	});
});
