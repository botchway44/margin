// The chat gate for a tool that only PREPARES a change (sheets_update), as it is really wired: the agentic loop, the pending-permission gate and the
// permission store, with only the Google call and the store's lists replaced. At Needs approval the call runs at once (the card under its result is the
// approval, so there is no second "Allow once" card); Blocked refuses; a tool the store did not list as approved-in-its-result still asks first.

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/database.service.ts', () => ({ DatabaseService: {} }));
vi.mock('#lib/utils/cap-img-size.ts', () => ({ capImageDataURLSize: async (url: string) => url }));

const run = vi.hoisted(() => ({ executeGoogleTool: vi.fn(), logEvent: vi.fn() }));

vi.mock('#lib/services/google.service.ts', async (original) => ({ ...(await original<object>()), executeGoogleTool: run.executeGoogleTool }));
vi.mock('#lib/services/runlog.ts', async (original) => ({ ...(await original<object>()), logEvent: run.logEvent }));

import { MessageRole, ToolPermissionDecision, ToolSource } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
import { permissionsStore } from '#lib/stores/permissions.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { AgenticFlowCallbacks } from '#lib/types/agentic.js';
import type { ApiChatMessageData } from '#lib/types/api.js';
import type { DatabaseMessage } from '#lib/types/database.js';
import type { PermissionSetting } from '#lib/utils/connector-permissions.ts';

const CONV = 'conv-change-card';
const MESSAGES: ApiChatMessageData[] = [{ content: 'hi', role: MessageRole.USER }];
const ARGS = JSON.stringify({ account: 'ana@example.com', cells: [{ cell: 'C296', value: 'Closed' }], id: 'abc' });

type Turn = (options: { onToolCallChunk?: (serialized: string) => void; onChunk?: (chunk: string) => void }) => void;

function results() {
	const created: unknown[][] = [];
	const callbacks: AgenticFlowCallbacks = {
		createAssistantMessage: async () => ({ id: 'a' }) as DatabaseMessage,
		createToolResultMessage: async (...args: unknown[]) => {
			created.push(args);

			return { id: 'm' } as DatabaseMessage;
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

	return { callbacks, text: (n = 0) => String(created[n]?.[1] ?? '') };
}

function script(name: string, args: string) {
	const turns: Turn[] = [(o) => o.onToolCallChunk?.(JSON.stringify([{ function: { arguments: args, name }, id: 'c1' }])), (o) => o.onChunk?.('done')];

	let n = 0;

	vi.spyOn(ChatService, 'sendMessage').mockImplementation(async (_m, options) => {
		turns[n++]?.(options as Parameters<Turn>[0]);
	});
}

function setting(value: PermissionSetting) {
	vi.spyOn(connectorPermissions, 'check').mockResolvedValue(value);
	vi.spyOn(connectorPermissions, 'refresh').mockResolvedValue(null);
}

const flow = (callbacks: AgenticFlowCallbacks) => agenticStore.runAgenticFlow({ callbacks, conversationId: CONV, messages: MESSAGES });
const pending = () => agenticStore.getPendingPermissionRequest(CONV);

beforeEach(() => {
	vi.restoreAllMocks();
	run.executeGoogleTool.mockReset().mockResolvedValue({ content: 'Prepared c-0123456789ab: 1 cell waits for the person\'s approval on the card below. Nothing is written yet.', isError: false });
	run.logEvent.mockReset();
	agenticStore.clearSession(CONV);
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(ChatService, 'normalizeMessagesForApi').mockImplementation(async (m) => m as ApiChatMessageData[]);
	vi.spyOn(toolsStore, 'fetchServerTools').mockResolvedValue();
	vi.spyOn(toolsStore, 'getToolServerLabel').mockReturnValue('Browser');
	vi.spyOn(toolsStore, 'getPermissionKey').mockReturnValue('tool-key');
	vi.spyOn(toolsStore, 'getToolSource').mockReturnValue(ToolSource.BROWSER);
	vi.spyOn(toolsStore, 'permissionTarget').mockImplementation((name) => ({ source: 'google', tool: name, unknown: name === 'sheets_update' ? 'changes' : 'reads' }));
	vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue(['sheets_update', 'sheets_read'].map((name) => ({ function: { name, parameters: {} }, type: 'function' })));
	vi.spyOn(permissionsStore, 'hasTool').mockReturnValue(false);
	vi.spyOn(connectorsStore, 'approvesInResult').mockImplementation(async (id, tool) => id === 'google' && tool === 'sheets_update');
});

describe('the change tool at Needs approval', () => {
	it('runs at once, with the chat it came from, and shows NO second Allow-once card', async () => {
		setting('ask');
		script('sheets_update', ARGS);
		const { callbacks, text } = results();

		await flow(callbacks);

		expect(pending()).toBeNull();
		expect(run.executeGoogleTool).toHaveBeenCalledTimes(1);
		expect(run.executeGoogleTool.mock.calls[0][0]).toBe('sheets_update');
		expect(run.executeGoogleTool.mock.calls[0][2]).toBe(CONV); // the store is told which chat the change belongs to
		expect(text()).toMatch(/^Prepared c-0123456789ab: /);
	});

	it('Blocked: refused with no card and nothing prepared', async () => {
		setting('blocked');
		script('sheets_update', ARGS);
		const { callbacks, text } = results();

		await flow(callbacks);

		expect(run.executeGoogleTool).not.toHaveBeenCalled();
		expect(text()).toMatch(/blocked in Connectors/);
	});

	it('a tool the store did not list as approved in its result still asks first (positive control: the same setting)', async () => {
		setting('ask');
		vi.spyOn(connectorsStore, 'approvesInResult').mockResolvedValue(false);
		script('sheets_update', ARGS);
		const { callbacks } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		expect(run.executeGoogleTool).not.toHaveBeenCalled();
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await done.catch(() => {});
	});
});
