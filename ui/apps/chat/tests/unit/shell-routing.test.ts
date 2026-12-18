// The agentic store sends the shell tool to the fenced service and every other tool where it went before.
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

describe('shell routing', () => {
	it('runs exec_shell_command through the fenced service and never through llama-server', async () => {
		const shell = vi
			.spyOn(ShellService, 'executeShell')
			.mockResolvedValue({ content: 'hi\n[exit code 0]', isError: false });
		const requests = play('exec_shell_command', { command: 'echo hi', timeout: 20 });

		await run();

		expect(shell).toHaveBeenCalledTimes(1);
		expect(shell.mock.calls[0][0]).toEqual({ command: 'echo hi', timeout: 20 });
		expect(shell.mock.calls[0][1]).toBe(CONV);
		expect(Array.isArray(shell.mock.calls[0][2])).toBe(true);
		expect(typeof shell.mock.calls[0][4]).toBe('function'); // the output streams into the call's row
		expect(executeTool).not.toHaveBeenCalled();
		expect(requests[1].at(-1)).toMatchObject({
			content: expect.stringContaining('hi'),
			role: 'tool'
		});
	});

	it('attaches the running call to its job so it can move to the background, and forgets it at the end', async () => {
		const { backgroundTasksStore } = await import('#lib/stores/background-tasks.svelte.ts');
		const attach = vi.spyOn(backgroundTasksStore, 'attach');
		const forget = vi.spyOn(backgroundTasksStore, 'forget');

		vi.spyOn(ShellService, 'executeShell').mockImplementation(
			async (_a, _c, _o, _s, _chunk, onJob) => {
				onJob?.(42);

				return { content: 'ok', isError: false };
			}
		);
		play('exec_shell_command', { command: 'echo hi' });
		await run();

		expect(attach).toHaveBeenCalledWith(CONV, 'call_0', 42);
		expect(forget).toHaveBeenCalledWith('call_0');
	});

	it('leaves the shell to llama-server only in a container runtime (no fenced shell offered)', async () => {
		withFencedShell([
			{
				definition: { function: { name: 'exec_shell_command', parameters: {} }, type: 'function' },
				display_name: 's',
				permissions: { write: true },
				tool: 'exec_shell_command',
				type: ToolSource.SERVER,
				uses_cwd: true
			}
		]);
		const shell = vi.spyOn(ShellService, 'executeShell');

		play('exec_shell_command', { command: 'echo hi' });

		const flow = run();

		// the page cannot tell a container from the host: llama-server's own shell asks every time (shell-llama-served.test.ts)
		await vi.waitFor(() => expect(agenticStore.getPendingPermissionRequest(CONV)).toBeTruthy());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ONCE);
		await flow;

		expect(shell).not.toHaveBeenCalled();
		expect(executeTool).toHaveBeenCalledTimes(1);
	});

	it('does not touch the shell service for another tool', async () => {
		const shell = vi.spyOn(ShellService, 'executeShell');

		play('read_file', { path: 'a.txt' });
		await run();

		expect(shell).not.toHaveBeenCalled();
		expect(executeTool).toHaveBeenCalledTimes(1);
	});

	it('refuses with the plain sentence when the fence is not available, and runs nothing else', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				url.endsWith('/api/ui-token')
					? Response.json({ token: 't' })
					: Response.json({ error: 'x' }, { status: 503 })
			)
		);
		const requests = play('exec_shell_command', { command: 'echo hi' });

		await run();
		vi.unstubAllGlobals();

		expect(String(requests[1].at(-1)?.content)).toContain('not available on this machine');
		expect(executeTool).not.toHaveBeenCalled();
		expect(shellFenceUnavailable()).toBe(true);

		// no fence: the next shell call asks, even at the level that runs everything, and offers no "always allow"
		settingsStore.config.toolApproval = 'all';
		const allowTool = vi.spyOn(permissionsStore, 'allowTool');

		vi.spyOn(ShellService, 'executeShell').mockResolvedValue({ content: 'ok', isError: false });
		play('exec_shell_command', { command: 'echo hi' });

		const flow = run();

		await vi.waitFor(() =>
			expect(agenticStore.getPendingPermissionRequest(CONV)?.managed).toBe(true)
		);
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALWAYS);
		await flow;
		delete (settingsStore.config as Record<string, unknown>).toolApproval;
		expect(allowTool).not.toHaveBeenCalled();

		// a command that ran again means the fence is there: clear the state for the tests after this one
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				url.endsWith('/api/ui-token')
					? Response.json({ token: 't' })
					: Response.json({ exit_code: 0, output: '', timed_out: false })
			)
		);
		vi.restoreAllMocks();
		await ShellService.executeShell({ command: 'true' }, CONV, []);
		vi.unstubAllGlobals();
		expect(shellFenceUnavailable()).toBe(false);
	});

	const askAnswer = {
		blocked: [],
		canRemember: true,
		folderStatus: 'ok',
		paths: [{ dir: '/other/dir', path: '/other/dir/x.txt' }],
		reason: '',
		verdict: 'ask'
	};

	function inChat() {
		vi.spyOn(conversationsStore, 'activeConversation', 'get').mockReturnValue({
			currNode: null,
			cwd: '/work/chat',
			id: CONV,
			lastModified: 0,
			name: 'chat'
		});
		guardAnswer.value = askAnswer;
	}

	async function runWithCard(decision: ToolPermissionDecision) {
		const shell = vi
			.spyOn(ShellService, 'executeShell')
			.mockResolvedValue({ content: 'ok', isError: false });

		settingsStore.config.toolApproval = 'ask';
		play('exec_shell_command', { command: 'touch /other/dir/x.txt' });

		const flow = run();

		await vi.waitFor(() => expect(agenticStore.getPendingPermissionRequest(CONV)).not.toBeNull());
		agenticStore.resolvePermission(CONV, decision);
		await flow;
		delete (settingsStore.config as Record<string, unknown>).toolApproval;

		return shell;
	}

	it('sends the folders approved in the outside card as `once`', async () => {
		inChat();
		expect((await runWithCard(ToolPermissionDecision.ONCE)).mock.calls[0][2]).toEqual([
			'/other/dir'
		]);
	});

	it('sends no `once` when the person chose "always allow" (the store holds the folder now)', async () => {
		inChat();
		expect((await runWithCard(ToolPermissionDecision.ALWAYS_FOLDER)).mock.calls[0][2]).toEqual([]);
	});

	it('sends no `once` when no card was shown (the automatic level), whatever the command names', async () => {
		inChat();
		const shell = vi
			.spyOn(ShellService, 'executeShell')
			.mockResolvedValue({ content: 'ok', isError: false });

		settingsStore.config.toolApproval = 'all';
		play('exec_shell_command', { command: 'touch /other/dir/x.txt' });
		await run();
		delete (settingsStore.config as Record<string, unknown>).toolApproval;

		expect(agenticStore.getPendingPermissionRequest(CONV)).toBeNull();
		expect(shell.mock.calls[0][2]).toEqual([]);
	});

	it('sends no `once` for a command that stays inside the folder', async () => {
		inChat();
		guardAnswer.value = {
			blocked: [],
			canRemember: true,
			folderStatus: 'ok',
			paths: [],
			reason: '',
			verdict: 'allow'
		};
		const shell = vi
			.spyOn(ShellService, 'executeShell')
			.mockResolvedValue({ content: 'ok', isError: false });

		play('exec_shell_command', { command: 'ls' });
		await run();

		expect(shell.mock.calls[0][2]).toEqual([]);
	});
});
