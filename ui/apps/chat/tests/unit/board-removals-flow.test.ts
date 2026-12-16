// "Allow removals in this chat" as wired: the agentic loop, the pending-permission gate and the board tools, with only the board's file store replaced.
import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/database.service.ts', () => ({ DatabaseService: { bulkDeleteConversations: async () => undefined } }));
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
import { AgenticGates } from '#lib/stores/agentic/gates.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { permissionsStore } from '#lib/stores/permissions.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { AgenticFlowCallbacks } from '#lib/types/agentic.js';
import type { ApiChatMessageData } from '#lib/types/api.js';
import type { SettingsChatServiceOptions } from '#lib/types/index.ts';
import type { DatabaseConversation, DatabaseMessage } from '#lib/types/database.js';
import type { PermissionSetting } from '#lib/utils/connector-permissions.ts';

const CONV = 'conv-board-removals';
const MESSAGES: ApiChatMessageData[] = [{ content: 'hi', role: MessageRole.USER }];

type Turn = (options: SettingsChatServiceOptions) => void;

const message = (id: string): DatabaseMessage => ({ content: '', children: [], convId: CONV, id, parent: null, role: MessageRole.ASSISTANT, timestamp: 0, type: MessageType.TEXT });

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
const onScreen = (id: string | null) => {
	const chat: DatabaseConversation | null = id === null ? null : { currNode: null, id, lastModified: 0, name: id };

	conversationsStore.activeConversation = chat;
};
const liveIds = (): string[] => {
	const parsed: { elements: { id: string; isDeleted?: boolean }[] } = JSON.parse(board.file);

	return parsed.elements.filter((e) => !e.isDeleted).map((e) => e.id);
};

beforeEach(() => {
	vi.restoreAllMocks();
	board.file = flowchart;
	agenticStore.clearSession(CONV);
	boardRemovals.keepOnly(null);
	onScreen(CONV);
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

	it('the answer to a chat that is not on screen counts as Allow once: no grant', async () => {
		level('ask');
		onScreen('conv-on-screen');
		script(call({ ids: ['s1'] }, 'c1'));

		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()?.offersRemovals).toBe(true));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_REMOVALS_CHAT);
		await done;

		expect(boardRemovals.allowed(CONV)).toBe(false);
		expect(boardRemovals.allowed('conv-on-screen')).toBe(false);
		expect(liveIds()).not.toContain('s1'); // this one call ran, as Allow once
	});

	it('a deleted chat loses the grant, by the real deletion path', async () => {
		boardRemovals.allow('conv-gone');
		boardRemovals.allow(CONV);
		await conversationsStore.bulkDeleteConversations(['conv-gone']);

		expect(boardRemovals.allowed('conv-gone')).toBe(false);
		expect(boardRemovals.allowed(CONV)).toBe(true);
	});
});

describe('the chat answer on a card that did not offer it grants nothing', () => {
	const other = (name: string) => JSON.stringify([{ function: { arguments: '{}', name }, id: 'x1' }]);

	it('an MCP tool card', async () => {
		level('ask');
		vi.spyOn(toolsStore, 'permissionTarget').mockReturnValue({ source: 'mcp-1', tool: 'mcp_tool', unknown: 'changes' });
		vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue([{ function: { name: 'mcp_tool', parameters: {} }, type: 'function' }]);
		script(other('mcp_tool'));

		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		expect(pending()?.offersRemovals).toBeUndefined();
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_REMOVALS_CHAT);
		await done;

		expect(boardRemovals.allowed(CONV)).toBe(false);
	});

	it('a plain tool card (not managed, so the gate passes any answer on)', async () => {
		vi.spyOn(toolsStore, 'permissionTarget').mockReturnValue(null);
		vi.spyOn(permissionsStore, 'hasTool').mockReturnValue(false);
		vi.spyOn(settingsStore, 'config', 'get').mockReturnValue({ ...settingsStore.config, toolApproval: 'ask' });
		vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue([{ function: { name: 'plain_tool', parameters: {} }, type: 'function' }]);
		script(other('plain_tool'));

		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		expect(pending()?.managed).toBeUndefined();
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_REMOVALS_CHAT);
		await done;

		expect(boardRemovals.allowed(CONV)).toBe(false);
	});

	it("a board_edit card that asks at board_edit's own level", async () => {
		vi.spyOn(connectorPermissions, 'check').mockImplementation(async (_source, tool) => (tool === 'board_edit' ? 'ask' : 'allow'));
		vi.spyOn(toolsStore, 'permissionTarget').mockReturnValue({ source: 'board', tool: 'board_edit', unknown: 'changes' });
		vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue([{ function: { name: 'board_edit', parameters: {} }, type: 'function' }]);
		script(JSON.stringify([{ function: { arguments: JSON.stringify({ operations: [{ id: 'n1', kind: 'box', label: 'New', op: 'add', x: 900, y: 900 }] }), name: 'board_edit' }, id: 'e1' }]));

		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		expect(pending()?.offersRemovals).toBeUndefined();
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_REMOVALS_CHAT);
		await done;

		expect(boardRemovals.allowed(CONV)).toBe(false);
	});
});

describe('the pending-permission gate', () => {
	it('passes the chat answer only on a managed card that offers it', async () => {
		vi.spyOn(toolsStore, 'getPermissionKey').mockReturnValue('tool-key');
		vi.spyOn(permissionsStore, 'hasTool').mockReturnValue(false);

		const gates = new AgenticGates();
		const ask = async (managed: boolean, offers: boolean) => {
			const answer = gates.requestPermission('g', 'board_remove', '', 'id', undefined, undefined, managed, undefined, 'q', offers);

			gates.resolvePermission('g', ToolPermissionDecision.ALLOW_REMOVALS_CHAT);

			return answer;
		};

		expect(await ask(true, true)).toBe(ToolPermissionDecision.ALLOW_REMOVALS_CHAT);
		expect(await ask(true, false)).toBe(ToolPermissionDecision.ONCE);
	});
});
