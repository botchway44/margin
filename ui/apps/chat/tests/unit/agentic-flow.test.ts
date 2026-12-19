// The agentic flow end to end, with the server and the tools mocked: what the
// model is sent each turn, and the order the flow's callbacks fire in.

import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// the chat store's folder guard: "allow" from /work unless a test sets another verdict (null: the store does not answer). A judged call with no store verdict is
// refused (C-444); the guard's own tests cover the verdicts.
const guard = vi.hoisted(() => ({
	answer: {
		blocked: [],
		canRemember: false,
		folder: '/work',
		folderStatus: 'ok',
		paths: [],
		reason: '',
		verdict: 'allow'
	} as object | null
}));
const ALLOW_FROM_WORK = guard.answer;

vi.mock('#lib/services/folder-guard.ts', async (original) => ({
	...(await original<object>()),
	checkToolCall: async () => guard.answer
}));

// the chat has no folder of its own to hand out (the store did not answer /api/chatfolder)
vi.mock('#lib/services/chat-folder.ts', () => ({ chatFolderFor: async () => null }));

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: {}
}));

// board_show's "once per run" is counted by the key the flow passes as `run`: a spy sees what each call was given
const boardRuns = vi.hoisted(() => ({
	runs: [] as (object | undefined)[],
	signals: [] as (AbortSignal | undefined)[]
}));

vi.mock('#lib/services/board-tools.service.ts', () => ({
	editPlanFor: async () => null,
	executeBoardTool: async (
		_name: string,
		_args: string,
		_chat: string | null,
		run: { run?: object; signal?: AbortSignal }
	) => {
		boardRuns.runs.push(run.run);
		boardRuns.signals.push(run.signal);

		return { content: 'ok', isError: false };
	},
	noteBoardChat: async () => undefined,
	removalPlanFor: async () => null
}));

// the cap draws on a canvas, which the unit tests do not have
let capImage: (url: string) => Promise<string>;

vi.mock('#lib/utils/cap-img-size.ts', () => ({
	capImageDataURLSize: (url: string) => capImage(url)
}));

// a test shortens the limit instead of waiting two minutes
let limitOverrideMs: number | undefined;

vi.mock('#lib/utils/tool-timeout.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/utils/tool-timeout.ts')>();

	return {
		...actual,
		toolTimeoutMs: (name: string, source: Parameters<typeof actual.toolTimeoutMs>[1]) =>
			limitOverrideMs ?? actual.toolTimeoutMs(name, source)
	};
});

import {
	BuiltInTool,
	ContentPartType,
	MessageRole,
	ToolPermissionDecision,
	ToolSource
} from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { ToolsService } from '#lib/services/tools.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { serverStore } from '#lib/stores/llama-server.svelte.ts';
import { COMPACT_TOOL } from '#lib/utils/output-tool.ts';
import { MidRunCompactor } from '@margin/agent-core';
import { modelsStore } from '#lib/stores/models/index.svelte.ts';
import { permissionsStore } from '#lib/stores/permissions.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { AgenticFlowCallbacks } from '#lib/types/agentic.js';
import type { ApiChatMessageData } from '#lib/types/api.js';
import type { ChatMessageTimings } from '#lib/types/chat.js';
import type { DatabaseMessage } from '#lib/types/database.js';
import { toolTimeoutMs } from '#lib/utils/tool-timeout.ts';

const CONV_ID = 'conv-1';
const USER_MESSAGES: ApiChatMessageData[] = [{ content: 'hi', role: MessageRole.USER }];
const IMAGE_DATA_URI = 'data:image/png;base64,AAAA';

type StreamOptions = {
	onChunk?: (chunk: string) => void;
	onReasoningChunk?: (chunk: string) => void;
	onTimings?: (timings?: ChatMessageTimings) => void;
	onToolCallChunk?: (serialized: string) => void;
};
type Turn = (options: StreamOptions) => void | Promise<void>;

function toolCalls(...names: string[]): string {
	return JSON.stringify(
		names.map((name, index) => ({ function: { arguments: '{}', name }, id: `call_${index}` }))
	);
}

// each request plays the next scripted turn; returns what every request was sent
function mockTurns(...turns: Turn[]): ApiChatMessageData[][] {
	const requests: ApiChatMessageData[][] = [];

	vi.spyOn(ChatService, 'sendMessage').mockImplementation(async (messages, options) => {
		requests.push(structuredClone(messages) as ApiChatMessageData[]);
		await turns[requests.length - 1]?.(options as StreamOptions);
	});

	return requests;
}

function mockTools(source: ToolSource, ...names: string[]) {
	vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue(
		names.map((name) => ({ function: { name, parameters: {} }, type: 'function' }))
	);
	vi.spyOn(toolsStore, 'getToolSource').mockReturnValue(source);
}

// callbacks that log their calls in order
function recorder() {
	const calls: unknown[][] = [];
	const log =
		(name: string) =>
		(...args: unknown[]) => {
			calls.push([name, ...args]);
		};

	let nextMessageId = 0;

	const createMessage =
		(name: string) =>
		async (...args: unknown[]) => {
			calls.push([name, ...args]);

			return { id: `msg_${nextMessageId++}` } as DatabaseMessage;
		};
	const callbacks: AgenticFlowCallbacks = {
		createAssistantMessage: createMessage('createAssistantMessage'),
		createToolResultMessage: createMessage('createToolResultMessage'),
		onAssistantTurnComplete: async (...args) => {
			calls.push(['onAssistantTurnComplete', ...args]);
		},
		onChunk: log('onChunk'),
		onError: log('onError'),
		onFlowComplete: log('onFlowComplete'),
		onReasoningChunk: log('onReasoningChunk'),
		onToolCallsStreaming: log('onToolCallsStreaming'),
		onTurnComplete: log('onTurnComplete'),
		updateToolResultMessage: async (...args) => {
			calls.push(['updateToolResultMessage', ...args]);
		}
	};

	return {
		callbacks,
		calls,
		named: (name: string) => calls.filter((call) => call[0] === name),
		names: () => calls.map((call) => call[0])
	};
}

function runFlow(callbacks: AgenticFlowCallbacks, signal?: AbortSignal, messages = USER_MESSAGES) {
	return agenticStore.runAgenticFlow({
		callbacks,
		conversationId: CONV_ID,
		messages,
		signal
	});
}

beforeEach(() => {
	guard.answer = ALLOW_FROM_WORK;
	vi.restoreAllMocks();
	capImage = async (url) => url;
	agenticStore.clearSession(CONV_ID);
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(ChatService, 'normalizeMessagesForApi').mockImplementation(
		async (messages) => messages as ApiChatMessageData[]
	);
	vi.spyOn(toolsStore, 'fetchServerTools').mockResolvedValue();
	vi.spyOn(toolsStore, 'getToolServerLabel').mockReturnValue('Browser');
	vi.spyOn(toolsStore, 'getPermissionKey').mockReturnValue('tool-key');
	vi.spyOn(permissionsStore, 'hasTool').mockReturnValue(true);
});

describe('board_show run key', () => {
	it('is one object per run, shared by every call of the run, and new for the next run in a chat that keeps ONE abort controller', async () => {
		mockTools(ToolSource.BROWSER, 'board_show');
		boardRuns.runs.length = 0;
		boardRuns.signals.length = 0;

		const chatController = new AbortController(); // the chat keeps this one between messages (stores/chat getOrCreateAbortController)
		const twoCalls = () =>
			mockTurns(
				(o) => o.onToolCallChunk?.(toolCalls('board_show')),
				(o) => o.onToolCallChunk?.(toolCalls('board_show')),
				(o) => o.onChunk?.('done')
			);

		twoCalls();
		await runFlow(recorder().callbacks, chatController.signal);
		twoCalls();
		await runFlow(recorder().callbacks, chatController.signal);

		const [a1, a2, b1, b2] = boardRuns.runs;

		expect(boardRuns.runs).toHaveLength(4);
		expect(a1).toBeDefined();
		expect(a1).toBe(a2); // two calls of one run
		expect(b1).toBe(b2);
		expect(b1).not.toBe(a1); // the next message is a new run
		expect(a1).not.toBe(chatController.signal);
		expect(new Set(boardRuns.signals).size).toBe(4); // every call has its own signal
	});
});

describe('agentic flow', () => {
	it('is not handled when no tool is enabled', async () => {
		vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue([]);

		const send = vi.spyOn(ChatService, 'sendMessage');

		expect(await runFlow(recorder().callbacks)).toEqual({ handled: false });
		expect(send).not.toHaveBeenCalled();
	});

	it('sends again, smaller, when the server refuses the request as too big (C-468)', async () => {
		mockTools(ToolSource.BROWSER, BuiltInTool.BROWSER_GET_DATETIME);

		const history: ApiChatMessageData[] = [
			{ content: 'read the files', role: MessageRole.USER },
			...[0, 1, 2, 3].flatMap((i): ApiChatMessageData[] => [
				{
					content: '',
					role: MessageRole.ASSISTANT,
					tool_calls: [
						{ function: { arguments: '{}', name: 'read_file' }, id: `r${i}`, type: 'function' }
					]
				},
				{ content: 'z'.repeat(60_000), role: MessageRole.TOOL, tool_call_id: `r${i}` }
			])
		];
		const refused = Object.assign(new Error('request exceeds the available context size'), {
			contextInfo: { n_ctx: 65536, n_prompt_tokens: 80922 }
		});
		const requests = mockTurns(
			() => {
				throw refused;
			},
			(options) => {
				options.onChunk?.('done');
				options.onTimings?.({ predicted_ms: 5, predicted_n: 2, prompt_ms: 1, prompt_n: 1 });
			}
		);
		const { callbacks } = recorder();

		expect(await runFlow(callbacks, undefined, history)).toEqual({ handled: true });
		expect(requests).toHaveLength(2);

		const size = (r: ApiChatMessageData[]) => JSON.stringify(r).length;

		expect(size(requests[1])).toBeLessThan(size(requests[0]));
	});

	it('compact_context answers with the numbers and compacts nothing while there is room (C-480)', async () => {
		mockTools(ToolSource.BROWSER, COMPACT_TOOL);
		vi.spyOn(serverStore, 'contextSize', 'get').mockReturnValue(65_536);

		const asked = vi.spyOn(MidRunCompactor.prototype, 'requestCompaction');
		const requests = mockTurns(
			(options) => {
				options.onToolCallChunk?.(toolCalls(COMPACT_TOOL));
				options.onTimings?.({ predicted_ms: 1, predicted_n: 1, prompt_ms: 1, prompt_n: 1 });
			},
			(options) => {
				options.onChunk?.('done');
				options.onTimings?.({ predicted_ms: 1, predicted_n: 1, prompt_ms: 1, prompt_n: 1 });
			}
		);

		expect(await runFlow(recorder().callbacks)).toEqual({ handled: true });
		expect(asked).toHaveBeenCalledWith(CONV_ID, 0);
		expect(requests).toHaveLength(2);
		expect(JSON.stringify(requests[1])).toContain('No need yet: about');
	});

	it('compact_context says so when the window size is not known (C-480)', async () => {
		mockTools(ToolSource.BROWSER, COMPACT_TOOL);
		vi.spyOn(serverStore, 'contextSize', 'get').mockReturnValue(null);

		const asked = vi.spyOn(MidRunCompactor.prototype, 'requestCompaction');
		const requests = mockTurns(
			(options) => {
				options.onToolCallChunk?.(toolCalls(COMPACT_TOOL));
				options.onTimings?.({ predicted_ms: 1, predicted_n: 1, prompt_ms: 1, prompt_n: 1 });
			},
			(options) => {
				options.onChunk?.('done');
				options.onTimings?.({ predicted_ms: 1, predicted_n: 1, prompt_ms: 1, prompt_n: 1 });
			}
		);

		expect(await runFlow(recorder().callbacks)).toEqual({ handled: true });
		expect(asked).toHaveBeenCalledWith(CONV_ID, 0);
		expect(requests).toHaveLength(2);
		expect(JSON.stringify(requests[1])).toContain('the size of the context window is not known');
	});

	it('runs a tool call, then lets the model answer', async () => {
		mockTools(ToolSource.BROWSER, BuiltInTool.BROWSER_GET_DATETIME);

		const requests = mockTurns(
			(options) => {
				options.onChunk?.('checking');
				options.onToolCallChunk?.(toolCalls(BuiltInTool.BROWSER_GET_DATETIME));
				options.onTimings?.({ predicted_ms: 10, predicted_n: 4, prompt_ms: 20, prompt_n: 8 });
			},
			(options) => {
				options.onReasoningChunk?.('hm');
				options.onChunk?.('it is noon');
				options.onTimings?.({ predicted_ms: 5, predicted_n: 2, prompt_ms: 1, prompt_n: 1 });
			}
		);
		const { callbacks, named, names } = recorder();

		expect(await runFlow(callbacks)).toEqual({ handled: true });
		expect(names()).toEqual([
			'onChunk',
			'onToolCallsStreaming',
			'onAssistantTurnComplete',
			'createToolResultMessage',
			'onTurnComplete',
			'createAssistantMessage',
			'onReasoningChunk',
			'onChunk',
			'onAssistantTurnComplete',
			'onTurnComplete',
			'onFlowComplete'
		]);

		const [toolTurn, finalTurn] = named('onAssistantTurnComplete');
		const call = {
			function: { arguments: '{}', name: BuiltInTool.BROWSER_GET_DATETIME },
			id: 'call_0',
			type: 'function'
		};

		expect(toolTurn.slice(1)).toEqual([
			'checking',
			undefined,
			{ predicted_ms: 10, predicted_n: 4, prompt_ms: 20, prompt_n: 8 },
			[call]
		]);
		expect(finalTurn.slice(1, 3)).toEqual(['it is noon', 'hm']);
		expect(finalTurn[4]).toBeUndefined();

		const [, toolCallId, toolResult, extras] = named('createToolResultMessage')[0];

		expect([toolCallId, extras]).toEqual(['call_0', undefined]);
		expect(requests[1].slice(1)).toEqual([
			{ content: 'checking', role: 'assistant', tool_calls: [call] },
			{ content: toolResult, role: 'tool', tool_call_id: 'call_0' }
		]);
		expect(named('onFlowComplete')[0][1]).toMatchObject({
			agentic: {
				llm: { predicted_ms: 15, predicted_n: 6, prompt_ms: 21, prompt_n: 9 },
				perTurn: [{ turn: 1 }, { turn: 2 }],
				toolCalls: [{ name: BuiltInTool.BROWSER_GET_DATETIME, success: true }],
				toolCallsCount: 1,
				turns: 2
			},
			predicted_n: 2
		});
		expect(agenticStore.getTotalToolCalls(CONV_ID)).toBe(1);
		expect(agenticStore.isRunning(CONV_ID)).toBe(false);
	});

	it('waits for permission and tells the model when it is denied (at the "ask" level)', async () => {
		mockTools(ToolSource.BROWSER, BuiltInTool.BROWSER_GET_DATETIME);
		vi.mocked(permissionsStore.hasTool).mockReturnValue(false);
		settingsStore.config.toolApproval = 'ask'; // the default level runs tools without asking

		const requests = mockTurns(
			(options) => options.onToolCallChunk?.(toolCalls(BuiltInTool.BROWSER_GET_DATETIME)),
			(options) => options.onChunk?.('ok')
		);
		const { callbacks, named } = recorder();
		const flow = runFlow(callbacks);

		await vi.waitFor(() =>
			expect(agenticStore.getPendingPermissionRequest(CONV_ID)).toEqual({
				serverLabel: 'Browser',
				toolCallId: 'call_0',
				toolName: BuiltInTool.BROWSER_GET_DATETIME
			})
		);
		agenticStore.resolvePermission(CONV_ID, ToolPermissionDecision.DENY);
		await flow;

		expect(named('createToolResultMessage')[0].slice(1)).toEqual([
			'call_0',
			'Tool execution was denied by the user.',
			undefined
		]);
		expect(requests[1][2]).toMatchObject({ content: 'Tool execution was denied by the user.' });
		expect(named('onFlowComplete')[0][1]).toMatchObject({
			agentic: { toolCalls: [{ success: false }] }
		});
	});

	it('runs a tool without asking at the default level (inside the opened folder: automatic)', async () => {
		mockTools(ToolSource.BROWSER, BuiltInTool.BROWSER_GET_DATETIME);
		vi.mocked(permissionsStore.hasTool).mockReturnValue(false);
		delete (settingsStore.config as Record<string, unknown>).toolApproval;

		mockTurns(
			(options) => options.onToolCallChunk?.(toolCalls(BuiltInTool.BROWSER_GET_DATETIME)),
			(options) => options.onChunk?.('ok')
		);
		const { callbacks, named } = recorder();

		await runFlow(callbacks); // nothing waits: if a prompt were needed this would hang

		expect(agenticStore.getPendingPermissionRequest(CONV_ID)).toBeNull();
		expect(named('createToolResultMessage')[0][2]).not.toBe(
			'Tool execution was denied by the user.'
		);
	});

	it('reports a failing tool to the model and goes on', async () => {
		mockTools(ToolSource.SERVER, 'read_file');
		vi.spyOn(ToolsService, 'executeTool').mockRejectedValue(new Error('no such file'));

		const requests = mockTurns(
			(options) => options.onToolCallChunk?.(toolCalls('read_file')),
			(options) => options.onChunk?.('sorry')
		);
		const { callbacks } = recorder();

		expect(await runFlow(callbacks)).toEqual({ handled: true });
		expect(requests[1][2]).toMatchObject({ content: 'Error: no such file', role: 'tool' });
	});

	it('takes an image out of a tool result and sends it to a model with vision', async () => {
		mockTools(ToolSource.SERVER, 'screenshot');
		vi.spyOn(ToolsService, 'executeTool').mockResolvedValue({
			content: `saved\n${IMAGE_DATA_URI}`,
			isError: false
		});
		vi.spyOn(modelsStore.props, 'modelSupportsVision').mockReturnValue(true);

		const requests = mockTurns(
			(options) => options.onToolCallChunk?.(toolCalls('screenshot')),
			(options) => options.onChunk?.('here')
		);
		const { callbacks, named } = recorder();

		await runFlow(callbacks);

		const [, , content, extras] = named('createToolResultMessage')[0];

		expect(content).toMatch(/^saved\n\[Attachment saved: .+\.png\]$/);
		expect(extras).toMatchObject([{ base64Url: IMAGE_DATA_URI, type: 'IMAGE' }]);
		expect(requests[1][2]).toEqual({
			content: [
				{ text: content, type: 'text' },
				{ image_url: { url: IMAGE_DATA_URI }, type: 'image_url' }
			],
			role: 'tool',
			tool_call_id: 'call_0'
		});
	});

	it('caps the image of a tool result for the model and stores it as it came', async () => {
		const capped = 'data:image/png;base64,BBBB';

		capImage = async () => capped;
		mockTools(ToolSource.SERVER, 'screenshot');
		vi.spyOn(ToolsService, 'executeTool').mockResolvedValue({
			content: IMAGE_DATA_URI,
			isError: false
		});
		vi.spyOn(modelsStore.props, 'modelSupportsVision').mockReturnValue(true);

		const requests = mockTurns(
			(options) => options.onToolCallChunk?.(toolCalls('screenshot')),
			(options) => options.onChunk?.('here')
		);
		const { callbacks, named } = recorder();

		await runFlow(callbacks);

		expect(named('createToolResultMessage')[0][3]).toMatchObject([{ base64Url: IMAGE_DATA_URI }]);
		expect(requests[1][2].content).toMatchObject([{}, { image_url: { url: capped } }]);
	});

	it('sends the image of a tool result as it is when the cap fails', async () => {
		capImage = async () => {
			throw new Error('Unsupported image MIME type');
		};
		mockTools(ToolSource.SERVER, 'screenshot');
		vi.spyOn(ToolsService, 'executeTool').mockResolvedValue({
			content: IMAGE_DATA_URI,
			isError: false
		});
		vi.spyOn(modelsStore.props, 'modelSupportsVision').mockReturnValue(true);

		const requests = mockTurns(
			(options) => options.onToolCallChunk?.(toolCalls('screenshot')),
			(options) => options.onChunk?.('here')
		);

		await runFlow(recorder().callbacks);

		expect(requests[1][2].content).toMatchObject([{}, { image_url: { url: IMAGE_DATA_URI } }]);
	});

	it('sends the media of an earlier tool result along in a later request', async () => {
		const earlier: ApiChatMessageData[] = [
			...USER_MESSAGES,
			{ content: '', role: MessageRole.ASSISTANT, tool_calls: JSON.parse(toolCalls('screenshot')) },
			{
				content: [
					{ text: 'saved', type: ContentPartType.TEXT },
					{ image_url: { url: IMAGE_DATA_URI }, type: ContentPartType.IMAGE_URL }
				],
				role: MessageRole.TOOL,
				tool_call_id: 'call_0'
			}
		];

		mockTools(ToolSource.SERVER, 'screenshot');

		const request = await agenticStore.requestFor(earlier);

		expect(request.messages[2]).toEqual(earlier[2]);
	});

	it('leaves the flow when a steering message is queued, skipping the tool calls left', async () => {
		mockTools(ToolSource.SERVER, 'first', 'second');
		vi.spyOn(ToolsService, 'executeTool').mockImplementation(async () => {
			agenticStore.injectSteeringMessage(CONV_ID, 'wait');

			return { content: 'first ran', isError: false };
		});

		const requests = mockTurns((options) =>
			options.onToolCallChunk?.(toolCalls('first', 'second'))
		);
		const { callbacks, named, names } = recorder();

		expect(await runFlow(callbacks)).toEqual({ handled: true });
		expect(named('createToolResultMessage').map((call) => call.slice(1, 3))).toEqual([
			['call_0', 'first ran'],
			['call_1', 'Tool execution was interrupted by a new user message.']
		]);
		expect(names().slice(-2)).toEqual(['onTurnComplete', 'onFlowComplete']);
		expect(requests).toHaveLength(1);
		expect(agenticStore.consumePendingSteeringMessage(CONV_ID)).toMatchObject({ content: 'wait' });
	});

	it('keeps the partial turn and reports the error when the stream fails', async () => {
		mockTools(ToolSource.BROWSER, BuiltInTool.BROWSER_GET_DATETIME);
		mockTurns((options) => {
			options.onChunk?.('par');

			throw new Error('HTTP 500');
		});

		const { callbacks, named, names } = recorder();
		const result = await runFlow(callbacks);

		expect(result).toMatchObject({ error: { message: 'HTTP 500' }, handled: true });
		expect(names()).toEqual(['onChunk', 'onAssistantTurnComplete', 'onFlowComplete', 'onError']);
		expect(named('onAssistantTurnComplete')[0].slice(1)).toEqual([
			'par',
			undefined,
			undefined,
			undefined
		]);
		expect(agenticStore.getLastError(CONV_ID)?.message).toBe('HTTP 500');
	});

	it('stops without a tool result when the user aborts during a tool call', async () => {
		const controller = new AbortController();

		mockTools(ToolSource.SERVER, 'slow');
		vi.spyOn(ToolsService, 'executeTool').mockImplementation(async () => {
			controller.abort();

			return { content: 'late', isError: false };
		});

		const requests = mockTurns((options) => options.onToolCallChunk?.(toolCalls('slow')));
		const { callbacks, named, names } = recorder();

		expect(await runFlow(callbacks, controller.signal)).toEqual({ handled: true });
		// the call is closed with a result, so the saved chat holds no tool call without one
		expect(named('createToolResultMessage').map((call) => call.slice(1, 2))).toEqual([['call_0']]);
		expect(names().slice(-1)).toEqual(['onFlowComplete']);
		expect(requests).toHaveLength(1);
	});

	it('leaves a tool that ignores the abort signal, keeping the steering message for the re-send', async () => {
		const controller = new AbortController();

		mockTools(ToolSource.SERVER, 'first', 'second');
		// never settles and never reads the signal, like search_chats
		vi.spyOn(ToolsService, 'executeTool').mockImplementation(() => new Promise(() => {}));

		const requests = mockTurns((options) =>
			options.onToolCallChunk?.(toolCalls('first', 'second'))
		);
		const { callbacks, named } = recorder();
		const flow = runFlow(callbacks, controller.signal);

		await vi.waitFor(() => expect(agenticStore.isRunning(CONV_ID)).toBe(true));
		agenticStore.injectSteeringMessage(CONV_ID, 'now');
		controller.abort(); // "Send immediately"

		expect(await flow).toEqual({ handled: true });
		expect(agenticStore.isRunning(CONV_ID)).toBe(false);
		expect(named('createToolResultMessage').map((call) => call[1])).toEqual(['call_0', 'call_1']);
		expect(requests).toHaveLength(1);
		expect(agenticStore.consumePendingSteeringMessage(CONV_ID)).toMatchObject({ content: 'now' });
	});

	it('answers a tool that never answers with an error after its time limit, then goes on', async () => {
		// Fake timers: the limit passes when the test says so, not after real milliseconds a loaded machine can stretch.
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		limitOverrideMs = 40;
		mockTools(ToolSource.SERVER, 'first', 'second');

		const execute = vi
			.spyOn(ToolsService, 'executeTool')
			.mockImplementationOnce(() => new Promise(() => {}))
			.mockResolvedValueOnce({ content: 'second ran', isError: false });
		const requests = mockTurns(
			(options) => options.onToolCallChunk?.(toolCalls('first', 'second')),
			(options) => options.onChunk?.('done')
		);
		const { callbacks, named } = recorder();

		try {
			let result: Awaited<ReturnType<typeof runFlow>> | undefined;

			const flow = runFlow(callbacks).then((done) => (result = done));

			// The flow has its own short timers (a yield before it starts the tool) as well as the tool's 40 ms limit, so the clock
			// moves 1 ms at a time with a few real ticks between steps: the yield fires first, the tool starts, then the limit passes.
			// Capped: a flow that never ends (the limit removed) fails below instead of hanging the file.
			for (let tick = 0; tick < 4000 && result === undefined; tick++) {
				for (let settle = 0; settle < 5; settle++)
					await new Promise<void>((resolve) => setImmediate(resolve));

				await vi.advanceTimersByTimeAsync(1);
			}

			expect(result).toEqual({ handled: true });
			await flow;
		} finally {
			limitOverrideMs = undefined;
			vi.useRealTimers();
		}

		expect(execute).toHaveBeenCalledTimes(2);

		const results = named('createToolResultMessage').map((call) => call.slice(1, 3));

		expect(results[0][0]).toBe('call_0');
		expect(String(results[0][1])).toContain('did not answer');
		expect(results[1]).toEqual(['call_1', 'second ran']);
		expect(requests).toHaveLength(2);
	}, 20_000);

	it('gives a shell command longer than a plain tool', () => {
		expect(toolTimeoutMs('exec_shell_command', ToolSource.SERVER)).toBeGreaterThan(
			toolTimeoutMs('read_file', ToolSource.SERVER)
		);
		expect(toolTimeoutMs('some_tool', ToolSource.MCP)).toBeGreaterThan(
			toolTimeoutMs('read_file', ToolSource.SERVER)
		);
	});

	it('starts a new flow after the old one was stopped', async () => {
		const controller = new AbortController();

		mockTools(ToolSource.SERVER, 'first');
		vi.spyOn(ToolsService, 'executeTool').mockImplementation(() => new Promise(() => {}));
		mockTurns((options) => options.onToolCallChunk?.(toolCalls('first')));

		const flow = runFlow(recorder().callbacks, controller.signal);

		await vi.waitFor(() => expect(agenticStore.isRunning(CONV_ID)).toBe(true));
		controller.abort();
		await flow;

		// Stop: the loading state and the queued messages go; a new message is a new flow, not a steering message
		expect(agenticStore.isRunning(CONV_ID)).toBe(false);
		expect(agenticStore.hasPendingSteeringMessage(CONV_ID)).toBe(false);
	});
});

describe('a file call with no store verdict or no folder (C-444)', () => {
	async function readOnce() {
		mockTools(ToolSource.SERVER, 'read_file');

		const execute = vi
			.spyOn(ToolsService, 'executeTool')
			.mockResolvedValue({ content: 'FILE-TEXT', isError: false });
		const requests = mockTurns(
			(options) => options.onToolCallChunk?.(toolCalls('read_file')),
			(options) => options.onChunk?.('done')
		);

		await runFlow(recorder().callbacks);

		return { execute, result: String(requests[1][2].content) };
	}

	it('is never run when the store gives no answer, with the chat having no folder at all', async () => {
		guard.answer = null;

		const { execute, result } = await readOnce();

		expect(execute).not.toHaveBeenCalled();
		expect(result).toMatch(/^Not run: /);
		expect(result).toMatch(/could not be reached/);
	});

	it('runs when the store allows it, from the folder the store judged from, though the page has no folder of its own', async () => {
		const { execute, result } = await readOnce();

		expect(result).toBe('FILE-TEXT');
		expect(execute).toHaveBeenCalledTimes(1);
		expect(execute.mock.calls[0][3]).toBe('/work'); // the cwd llama-server gets is the one the store judged from
	});

	it('is refused when the store allowed it but named no folder to run from (guard and tool must use one folder)', async () => {
		guard.answer = { ...(ALLOW_FROM_WORK as object), folder: '' };

		const { execute, result } = await readOnce();

		expect(execute).not.toHaveBeenCalled();
		expect(result).toMatch(/^Not run: /);
	});
});
