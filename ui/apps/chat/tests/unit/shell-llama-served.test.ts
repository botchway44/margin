// A shell that llama-server serves itself (an old run.sh, a custom TOOLS list, or TOOLS_RUNTIME=docker:*) runs on the host or in a container the page cannot tell apart: it asks before every command at every level, with no "always" (docs/plans/shell-fence.md 5.1).
import { ToolPermissionDecision, ToolSource } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { shellFenceUnavailable, ShellService } from '#lib/services/shell.service.ts';
import { ToolsService } from '#lib/services/tools.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { permissionsStore } from '#lib/stores/permissions.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { AgenticFlowCallbacks } from '#lib/types/agentic.js';
import type { ApiChatMessageData } from '#lib/types/api.js';
import type { DatabaseMessage } from '#lib/types/database.js';
import { withFencedShell } from '#lib/utils/shell-tool.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/database.service.ts', () => ({ DatabaseService: {} }));

// the store's verdict on a file call: "allow" unless a test sets another (null = the store does not answer: a judged call is then refused)
const ALLOW = vi.hoisted(() => ({
	blocked: [],
	canRemember: false,
	folder: '/work',
	folderStatus: 'ok',
	paths: [],
	reason: '',
	verdict: 'allow'
}));
const guardAnswer = vi.hoisted(() => ({ value: null as object | null }));

vi.mock('#lib/services/folder-guard.ts', async (original) => ({
	...(await original<object>()),
	allowFolder: async () => null,
	checkToolCall: async () => guardAnswer.value
}));

const CONV = 'conv-shell';

type StreamOptions = { onChunk?: (c: string) => void; onToolCallChunk?: (s: string) => void };

function callOf(name: string, args: object): string {
	return JSON.stringify([{ function: { arguments: JSON.stringify(args), name }, id: 'call_0' }]);
}

function play(name: string, args: object): ApiChatMessageData[][] {
	const requests: ApiChatMessageData[][] = [];
	const turns: ((o: StreamOptions) => void)[] = [
		(o) => o.onToolCallChunk?.(callOf(name, args)),
		(o) => o.onChunk?.('done')
	];

	vi.spyOn(ChatService, 'sendMessage').mockImplementation(async (messages, options) => {
		requests.push(structuredClone(messages) as ApiChatMessageData[]);
		turns[requests.length - 1]?.(options as StreamOptions);
	});
	vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue([
		{ function: { name, parameters: {} }, type: 'function' }
	]);
	vi.spyOn(toolsStore, 'getToolSource').mockReturnValue(ToolSource.SERVER);

	return requests;
}

function callbacks(): AgenticFlowCallbacks {
	let id = 0;

	const create = async () => ({ id: `m${id++}` }) as DatabaseMessage;

	return {
		createAssistantMessage: create,
		createToolResultMessage: create,
		onAssistantTurnComplete: async () => {},
		onChunk: () => {},
		onError: () => {},
		onFlowComplete: () => {},
		onReasoningChunk: () => {},
		onToolCallsStreaming: () => {},
		onTurnComplete: () => {},
		updateToolResultMessage: async () => {}
	};
}

const run = () =>
	agenticStore.runAgenticFlow({
		callbacks: callbacks(),
		conversationId: CONV,
		messages: [{ content: 'hi', role: 'user' }]
	});

let executeTool: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	guardAnswer.value = ALLOW;
	vi.restoreAllMocks();
	agenticStore.clearSession(CONV);
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(ChatService, 'normalizeMessagesForApi').mockImplementation(
		async (m) => m as ApiChatMessageData[]
	);
	vi.spyOn(toolsStore, 'fetchServerTools').mockResolvedValue();
	vi.spyOn(toolsStore, 'getToolServerLabel').mockReturnValue('Server');
	vi.spyOn(toolsStore, 'getPermissionKey').mockReturnValue('k');
	vi.spyOn(permissionsStore, 'hasTool').mockReturnValue(true);
	withFencedShell([
		{
			definition: { function: { name: 'write_file', parameters: {} }, type: 'function' },
			display_name: 'w',
			permissions: { write: true },
			tool: 'write_file',
			type: ToolSource.SERVER,
			uses_cwd: true
		}
	]); // the default: llama-server serves no shell, the app's fenced one is offered
	executeTool = vi
		.spyOn(ToolsService, 'executeTool')
		.mockResolvedValue({ content: 'file text', isError: false });
});

const SERVED_SHELL = {
	definition: { function: { name: 'exec_shell_command', parameters: {} }, type: 'function' },
	display_name: 's',
	permissions: { write: true },
	tool: 'exec_shell_command',
	type: ToolSource.SERVER,
	uses_cwd: true
} as const;
const WRITE_FILE = {
	...SERVED_SHELL,
	definition: { function: { name: 'write_file', parameters: {} }, type: 'function' },
	tool: 'write_file'
} as const;

async function askedOnce(level: string): Promise<{ managed: boolean | undefined; ran: number }> {
	settingsStore.config.toolApproval = level;
	const allowTool = vi.spyOn(permissionsStore, 'allowTool');

	play('exec_shell_command', { command: 'echo hi' });

	const flow = run();

	await vi.waitFor(() => expect(agenticStore.getPendingPermissionRequest(CONV)).toBeTruthy());
	const managed = agenticStore.getPendingPermissionRequest(CONV)?.managed;

	agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALWAYS); // even "always" must not be remembered
	await flow;
	delete (settingsStore.config as Record<string, unknown>).toolApproval;
	expect(allowTool).not.toHaveBeenCalled();

	return { managed, ran: executeTool.mock.calls.length };
}

describe('a shell llama-server serves itself', () => {
	it.each(['all', 'folder', 'normal'])(
		'asks before the command at level %s, with no "always"',
		async (level) => {
			withFencedShell([SERVED_SHELL]);

			expect(await askedOnce(level)).toEqual({ managed: true, ran: 1 });
		}
	);

	it('does not run the command before the person answers', async () => {
		withFencedShell([SERVED_SHELL]);
		settingsStore.config.toolApproval = 'all';
		play('exec_shell_command', { command: 'echo hi' });

		const flow = run();

		await vi.waitFor(() => expect(agenticStore.getPendingPermissionRequest(CONV)).toBeTruthy());
		expect(executeTool).not.toHaveBeenCalled();
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await flow;
		delete (settingsStore.config as Record<string, unknown>).toolApproval;
		expect(executeTool).not.toHaveBeenCalled();
	});

	it('is the same in a container runtime: the page cannot tell it from the host, so it asks there too', async () => {
		withFencedShell([SERVED_SHELL, WRITE_FILE]);

		expect(await askedOnce('folder')).toEqual({ managed: true, ran: 1 });
	});

	it('positive control: the app\'s own fenced shell is unchanged (no card at "all" and at "folder" inside the folder)', async () => {
		withFencedShell([WRITE_FILE]);
		const shell = vi
			.spyOn(ShellService, 'executeShell')
			.mockResolvedValue({ content: 'ok', isError: false });

		for (const level of ['all', 'folder']) {
			settingsStore.config.toolApproval = level;
			play('exec_shell_command', { command: 'echo hi' });
			await run();
			expect(agenticStore.getPendingPermissionRequest(CONV)).toBeFalsy();
		}
		delete (settingsStore.config as Record<string, unknown>).toolApproval;
		expect(shell).toHaveBeenCalledTimes(2);
		expect(executeTool).not.toHaveBeenCalled();
	});

	it('another tool served by llama-server is not asked about at "all"', async () => {
		withFencedShell([SERVED_SHELL]);
		settingsStore.config.toolApproval = 'all';
		play('read_file', { path: 'a.txt' });
		await run();
		delete (settingsStore.config as Record<string, unknown>).toolApproval;

		expect(executeTool).toHaveBeenCalledTimes(1);
		expect(agenticStore.getPendingPermissionRequest(CONV)).toBeFalsy();
	});
});
