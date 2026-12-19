/**
 * AgenticStore - Llama Chat's side of the agentic loop
 *
 * The loop itself is `@ggml-org/llama-harness`: it streams each LLM turn, runs
 * the tool calls and enforces the turn limit. This store gives it what the
 * app owns: ChatService as its inference client, the enabled tools behind
 * the permission gate, and the callbacks that persist each turn as one
 * assistant message (with tool_calls) and one tool result message per call.
 *
 * Waits on the permission/continue/steering gates owned by {@link AgenticGates}.
 */

import {
	createHarness,
	type InferenceClient,
	type InferenceEvent,
	type Message,
	type Tool,
	type ToolCall,
	type ToolContext,
	type ToolResult
} from '@ggml-org/llama-harness';
import {
	COMPACTION,
	DEFAULT_AGENTIC_CONFIG,
	NEWLINE,
	SETTINGS_KEYS
} from '#lib/constants/index.ts';
import {
	AUDIO_MIME_TO_EXTENSION,
	DATA_URI_BASE64_REGEX,
	DEFAULT_AUDIO_EXTENSION,
	DEFAULT_IMAGE_EXTENSION,
	IMAGE_MIME_TO_EXTENSION,
	MCP_ATTACHMENT_NAME_PREFIX,
	MIME_TYPE_PREFIXES
} from '#lib/constants/index.ts';
import { BuiltInTool, ToolPermissionDecision, ToolSource } from '#lib/enums/index.ts';
import {
	AttachmentType,
	HarnessEventType,
	InferenceEventType,
	MessageRole,
	MimeTypePrefix,
	ToolCallType
} from '#lib/enums/index.ts';
import { gateBoardCall, settleBoardAnswer } from '#lib/services/board-gate.ts';
import {
	type BoardGrant,
	executeBoardTool,
	noteBoardChat
} from '#lib/services/board-tools.service.ts';
import { appTabUrl, executeBrowserTool } from '#lib/services/browser.service.ts';
import {
	firstUseEvent,
	gateFirstUse,
	settleFirstUse,
	typedUserText
} from '#lib/services/browser-choice-gate.ts';
import { type FallbackWhy, openFallbackBeforeAsk } from '#lib/services/browser-fallback.ts';
import { chatFolderFor } from '#lib/services/chat-folder.ts';
import { executeComputerTool } from '#lib/services/computer.service.ts';
import { putPermissions } from '#lib/services/connector-permissions.service.ts';
import { downloadHosts } from '#lib/services/download-sources.service.ts';
import {
	allowFolder,
	checkToolCall,
	folderProblemText,
	JUDGED_TOOLS,
	unansweredReason
} from '#lib/services/folder-guard.ts';
import { executeGoogleTool } from '#lib/services/google.service.ts';
import { ChatService } from '#lib/services/index.ts';
import { ensureLearningMemory, learningPrivateScope } from '#lib/services/learning-memory.ts';
import { chatStoreMidRun } from '#lib/services/midrun-store.ts';
import { executeNotebookTool } from '#lib/services/notebook.service.ts';
import { executeOutputTool } from '#lib/services/output.service.ts';
import { ReadMediaService } from '#lib/services/read-media.service.ts';
import { STORE_URL } from '#lib/services/remote-db.ts';
import { logEvent } from '#lib/services/runlog.ts';
import { SandboxService } from '#lib/services/sandbox.service.ts';
import { executeSandboxMachineTool } from '#lib/services/sandbox-machine.service.ts';
import { executeScheduleTool } from '#lib/services/schedule.service.ts';
import { SearchChatsService } from '#lib/services/search-chats.service.ts';
import { shellFenceUnavailable, ShellService } from '#lib/services/shell.service.ts';
import { describeError } from '#lib/services/store-error.ts';
import { summarizeViaStore } from '#lib/services/summary.ts';
import { summaryInputLimit } from '#lib/services/summary-limit.ts';
import { executeTaskTool } from '#lib/services/tasks.service.ts';
import { ToolsService } from '#lib/services/tools.service.ts';
import { executeWebTool } from '#lib/services/web.service.ts';
// direct imports between stores, not via the barrel, to avoid circular deps
import { AgenticGates } from '#lib/stores/agentic/gates.svelte.ts';
import { type GuardOutcome, judgeToolCall } from '#lib/stores/agentic/guard-verdict.ts';
import { backgroundTasksStore } from '#lib/stores/background-tasks.svelte.ts';
import { boardRemovals } from '#lib/stores/board-removals.svelte.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { folderState } from '#lib/stores/folder-state.svelte.ts';
import { serverStore } from '#lib/stores/llama-server.svelte.ts';
import { mcpStore } from '#lib/stores/mcp/index.svelte.ts';
import { modelsStore } from '#lib/stores/models/index.svelte.ts';
import { projectsStore } from '#lib/stores/projects.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { signedInFirstUse } from '#lib/stores/signed-in-first-use.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type {
	AgenticFlowCallbacks,
	AgenticFlowOptions,
	AgenticMessage,
	AgenticToolPolicy,
	PendingPermissionRequest,
	SteeringMessage
} from '#lib/types/agentic.js';
import type { ApiChatMessageData } from '#lib/types/api.js';
import type { ChatMessagePromptProgress, ChatMessageTimings } from '#lib/types/chat.js';
import type { DatabaseMessageExtra } from '#lib/types/database.js';
import type {
	AgenticConfig,
	AgenticFlowParams,
	AgenticFlowResult,
	AgenticSession,
	MCPToolCall,
	SettingsConfigType,
	ToolExecutionResult
} from '#lib/types/index.ts';
import type { OpenAIToolDefinition } from '#lib/types/mcp.js';
import { createAsyncQueue } from '#lib/utils/async-queue.ts';
import { dropSentImages } from '#lib/utils/blind-history.ts';
import { isBoardTool } from '#lib/utils/board/board-tools.ts';
import { BROWSER_TOOLS, type BrowserToolName } from '#lib/utils/browser-tool.ts';
import { autoCompactFraction } from '#lib/utils/compaction-setting.ts';
import { COMPUTER_TOOLS, type ComputerToolName } from '#lib/utils/computer-tool.ts';
import { type CallDecision, decideCall } from '#lib/utils/connector-permissions.ts';
import { rememberStubs, stubbedKeysIn } from '#lib/utils/context-fit.ts';
import { fenceToolResult } from '#lib/utils/download-fence.ts';
import { dataDir } from '#lib/utils/episodes-dir.ts';
import { blockedPrivatePaths, outsidePaths } from '#lib/utils/folder-scope.ts';
import { GOOGLE_TOOLS, type GoogleToolName } from '#lib/utils/google-tool.ts';
import { fitForSummary, reduceForSummary } from '#lib/utils/index.ts';
import {
	executeBrowserInfoTool,
	executeGetDatetimeTool,
	isAbortError,
	throwIfAborted
} from '#lib/utils/index.ts';
import { LoopGuard, REPEAT_BLOCKED_MESSAGE } from '#lib/utils/loop-guard.ts';
import { toolResultMediaParts } from '#lib/utils/media-content-parts.ts';
import { MemoryBudget, type MemoryUsage } from '#lib/utils/memory-budget.ts';
import { MidRunCompactor } from '#lib/utils/midrun-compaction.ts';
import {
	calibrateFromReply,
	MAX_OVERFLOW_RETRIES,
	readOverflow,
	retryTarget,
	shrinkAfterOverflow
} from '#lib/utils/token-scale.ts';
import { NOTEBOOK_TOOLS, type NotebookToolName } from '#lib/utils/notebook-tool.ts';
import { COMPACT_TOOL, compactToolReply, OUTPUT_TOOLS } from '#lib/utils/output-tool.ts';
import { SANDBOX_MACHINE_TOOLS } from '#lib/utils/sandbox-machine-tool.ts';
import { SCHEDULE_TOOLS, type ScheduleToolName } from '#lib/utils/schedule-tool.ts';
import { fencedShellActive, servedShellActive } from '#lib/utils/shell-tool.ts';
import {
	alwaysChange,
	approvedNote,
	argsOfCall,
	chatGrantKey,
	decideSignedIn,
	groupOfKind,
	SIGNED_IN_REJECTED,
	SIGNED_IN_SOURCE,
	type SignedInDecision,
	signedInUse,
	UNREADABLE_ARGS
} from '#lib/utils/signed-in-access.ts';
import { TASK_TOOLS, type TaskToolName } from '#lib/utils/task-tool.ts';
import { approvalPlan, normalizeApproval } from '#lib/utils/tool-approval.ts';
import { toolTimeoutMs } from '#lib/utils/tool-timeout.ts';
import { WEB_TOOLS, type WebToolName } from '#lib/utils/web-tool.ts';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { toast } from 'svelte-sonner';

/** How much of a running shell command's output the page keeps for the live view. */
const LIVE_SHELL_CHARS = 60_000;

function createDefaultSession(): AgenticSession {
	return {
		currentTurn: 0,
		executingToolCallId: null,
		flowRootMessageId: null,
		isRunning: false,
		lastError: null,
		liveLlm: null,
		pendingPermissionRequest: null,
		startedAt: null,
		streamingToolCall: null,
		toolCallStartedAt: {},
		totalToolCalls: 0
	};
}

function toAgenticMessages(messages: ApiChatMessageData[]): AgenticMessage[] {
	return messages.map((message) => {
		if (
			message.role === MessageRole.ASSISTANT &&
			message.tool_calls &&
			message.tool_calls.length > 0
		) {
			return {
				content: message.content,
				reasoning_content: message.reasoning_content,
				role: MessageRole.ASSISTANT,
				tool_calls: message.tool_calls.map((call, index) => ({
					function: {
						arguments: call.function?.arguments ?? '',
						name: call.function?.name ?? ''
					},
					id: call.id ?? `call_${index}`,
					type: (call.type as ToolCallType.FUNCTION) ?? ToolCallType.FUNCTION
				}))
			} satisfies AgenticMessage;
		}

		if (message.role === MessageRole.ASSISTANT) {
			return {
				content: message.content,
				reasoning_content: message.reasoning_content,
				role: MessageRole.ASSISTANT
			} satisfies AgenticMessage;
		}

		if (message.role === MessageRole.TOOL && message.tool_call_id) {
			return {
				// a stored tool result can hold media parts after its text
				content: message.content ?? '',
				role: MessageRole.TOOL,
				tool_call_id: message.tool_call_id
			} satisfies AgenticMessage;
		}

		return {
			content: message.content ?? '',
			role: message.role as MessageRole.SYSTEM | MessageRole.USER
		} satisfies AgenticMessage;
	});
}

/** The timings with the task's wall time since `startedAt` on its run totals, when it has them. */
function withTotalTime<T extends ChatMessageTimings | undefined>(timings: T, startedAt: number): T {
	if (!timings?.agentic) return timings;

	return { ...timings, agentic: { ...timings.agentic, totalMs: Date.now() - startedAt } };
}

/** About what the tool definitions add to a request, beside its messages (the mid-run compaction measures the two together). */
const TOOL_DEFINITION_TOKENS = 1500;

class AgenticStore {
	// permission, continue and steering gates the loop waits on between turns
	private gates = new AgenticGates();
	/** The repeat guard of the run in each conversation, and the runs it stopped. */
	private loopGuards = new Map<string, LoopGuard>();
	private loopStopped = new Set<string>();
	// what one question may read of the stored notes (utils/memory-budget.ts); a new one for every run, so every new message starts again
	private memoryBudgets = new Map<string, MemoryBudget>();
	// what each run has spent of it, for the Context tab (counts and node ids only); reactive, a copy of the budget after every change
	private memoryUsages = new SvelteMap<string, MemoryUsage>();
	private midRun = new MidRunCompactor({
		enabled: () => autoCompactFraction(settingsStore.config) !== null,
		// what a request adds to the run's messages: the tool definitions. The notes are in the messages already (the request is built once, with them).
		extraTokens: () => TOOL_DEFINITION_TOKENS,
		onEvent: (kind, data, convId) => {
			logEvent(kind, convId, data);

			if (kind === 'compaction.midrun_start') {
				toast.info('This task is long: summarizing its earlier steps so it can keep going.');
			}
		},
		onSaved: (convId, record) => this.midRunSaved.saveCompaction(convId, record),
		summarize: async (messages) => {
			const window = serverStore.contextSize;
			const limit = Math.min(
				window ? Math.floor(window * 0.75) : Infinity,
				await summaryInputLimit()
			);
			// history bigger than the summary window: chunk summaries first (agent-core chunked-summary.ts); a history that fits is sent as it is
			const reduced = Number.isFinite(limit)
				? await reduceForSummary(
						messages,
						limit,
						COMPACTION.MIDRUN_PROMPT,
						async (chunk) => (await summarizeViaStore(chunk, COMPACTION.MIDRUN_PROMPT)).summary
					)
				: messages;
			const fitted = Number.isFinite(limit) ? fitForSummary(reduced, limit) : reduced;

			return (await summarizeViaStore(fitted, COMPACTION.MIDRUN_PROMPT)).summary;
		},
		threshold: () => autoCompactFraction(settingsStore.config) ?? COMPACTION.AUTO_THRESHOLD,
		windowTokens: () => serverStore.contextSize
	});
	/** Summarizes the older part of a run in the model's request when the run fills the window (see midrun-compaction.ts). */
	/** The chat's saved mid-run summary and stubbed results: a reload in the middle of a run takes them back instead of redoing them (utils/midrun-record.ts). */
	private midRunSaved = chatStoreMidRun();
	private sessions = new SvelteMap<string, AgenticSession>();
	/** "Allow for this chat" answers of the signed-in browser's run-code card: the sites (chatGrantKey) per chat. Memory only: gone on a reload, a restart or when the chat is deleted, and never read by another chat or a job. */
	private signedInChatGrants = new Map<string, { epoch: number; sites: Set<string> }>();
	/** Chats whose person rejected the signed-in browser in the run now going: it is not used, nor asked about, again in that run */
	private signedInRejected = new Set<string>();

	get isAnyRunning(): boolean {
		for (const session of this.sessions.values()) {
			if (session.isRunning) return true;
		}

		return false;
	}

	get isReady(): boolean {
		return true;
	}

	clearError(conversationId: string): void {
		this.updateSession(conversationId, { lastError: null });
	}

	clearSession(conversationId: string): void {
		this.sessions.delete(conversationId);
		this.signedInChatGrants.delete(conversationId);
		boardRemovals.revoke(conversationId);
		signedInFirstUse.forget(conversationId);
	}

	/**
	 * Clear the pending steering message without consuming it.
	 */
	clearSteeringMessage(conversationId: string): void {
		this.gates.clearSteeringMessage(conversationId);
	}

	constructor() {
		// "Allow removals in this chat" ends when the person goes to another chat or a new one
		boardRemovals.watch(() => conversationsStore.activeConversation?.id ?? null);
		signedInFirstUse.watch(() => conversationsStore.activeConversation?.id ?? null);

		// drop per-conversation session state when the conversation is deleted,
		// otherwise every conversation that ever ran a flow leaks a session here
		conversationsStore.onConversationsDeleted((convIds) => {
			for (const convId of convIds) {
				this.sessions.delete(convId);
				this.signedInChatGrants.delete(convId);
				boardRemovals.revoke(convId);
				signedInFirstUse.forget(convId);
			}
		});
	}

	/**
	 * Consume and return the pending steering message for re-sending.
	 * Called by chatStore after the agentic flow exits.
	 */
	consumePendingSteeringMessage(conversationId: string): SteeringMessage | null {
		return this.gates.consumePendingSteeringMessage(conversationId);
	}

	getActiveSessions(): Array<{ conversationId: string; session: AgenticSession }> {
		const active: Array<{ conversationId: string; session: AgenticSession }> = [];

		for (const [conversationId, session] of this.sessions.entries()) {
			if (session.isRunning) active.push({ conversationId, session });
		}

		return active;
	}

	getConfig(settings: SettingsConfigType): AgenticConfig {
		const maxTurns = Number(settings.agenticMaxTurns) || DEFAULT_AGENTIC_CONFIG.maxTurns;
		const hasTools =
			mcpStore.hasEnabledServers() ||
			toolsStore.serverTools.length > 0 ||
			toolsStore.browserTools.length > 0 ||
			toolsStore.customTools.length > 0;

		return {
			enabled: hasTools && DEFAULT_AGENTIC_CONFIG.enabled,
			maxTurns
		};
	}

	getCurrentTurn(conversationId: string): number {
		return this.sessions.get(conversationId)?.currentTurn ?? 0;
	}

	getExecutingToolCallId(conversationId: string): string | null {
		return this.sessions.get(conversationId)?.executingToolCallId ?? null;
	}

	// read-only: safe to call from derivations, unlike getSession
	getFlowRootMessageId(conversationId: string): string | null {
		return this.sessions.get(conversationId)?.flowRootMessageId ?? null;
	}

	getLastError(conversationId: string): Error | null {
		return this.sessions.get(conversationId)?.lastError ?? null;
	}

	// read-only: safe to call from derivations, unlike getSession
	getLiveLlmTotals(conversationId: string): AgenticSession['liveLlm'] {
		return this.sessions.get(conversationId)?.liveLlm ?? null;
	}

	getPendingContinueRequest(conversationId: string): boolean {
		return this.gates.getPendingContinueRequest(conversationId);
	}

	getPendingPermissionRequest(conversationId: string): PendingPermissionRequest | null {
		return this.gates.getPendingPermissionRequest(conversationId);
	}

	getPendingSteeringMessageContent(conversationId: string): string | null {
		return this.gates.getPendingSteeringMessageContent(conversationId);
	}

	getPendingSteeringMessageExtras(conversationId: string): DatabaseMessageExtra[] | undefined {
		return this.gates.getPendingSteeringMessageExtras(conversationId);
	}

	getSession(conversationId: string): AgenticSession {
		let session = this.sessions.get(conversationId);

		if (!session) {
			session = createDefaultSession();
			this.sessions.set(conversationId, session);
		}

		return session;
	}

	/** When the running flow started (ms since epoch), or null when idle. */
	getStartedAt(conversationId: string): number | null {
		return this.sessions.get(conversationId)?.startedAt ?? null;
	}

	getStreamingToolCall(conversationId: string): { name: string; arguments: string } | null {
		return this.sessions.get(conversationId)?.streamingToolCall ?? null;
	}

	/** When a call of the running flow started (ms since epoch), or null when it has not. */
	getToolCallStartedAt(conversationId: string, toolCallId: string): number | null {
		return this.sessions.get(conversationId)?.toolCallStartedAt[toolCallId] ?? null;
	}

	getTotalToolCalls(conversationId: string): number {
		return this.sessions.get(conversationId)?.totalToolCalls ?? 0;
	}

	hasPendingSteeringMessage(conversationId: string): boolean {
		return this.gates.hasPendingSteeringMessage(conversationId);
	}

	/**
	 * Queue a steering message. When the current agentic turn completes,
	 * the flow exits and the caller re-sends the message as a normal chat message.
	 */
	injectSteeringMessage(
		conversationId: string,
		content: string,
		extras?: DatabaseMessageExtra[]
	): void {
		this.gates.injectSteeringMessage(conversationId, content, extras);
	}

	isRunning(conversationId: string): boolean {
		return this.sessions.get(conversationId)?.isRunning ?? false;
	}

	/** What the latest run of this chat has read of the stored notes (notes opened, exact-words lookups, which notes), or zeros before any run. Reactive. */
	memoryUsageFor(conversationId: string): MemoryUsage {
		return this.memoryUsages.get(conversationId) ?? { exact: 0, notes: 0, opened: [] };
	}

	/**
	 * What a request of the chat sends under this tool policy: its messages
	 * as the agentic flow shapes them, and the tools it offers, none when the
	 * flow does not run. A request built from it shares the prefix the server
	 * cached for the conversation.
	 */
	async requestFor(
		messages: ApiChatMessageData[],
		toolPolicy?: AgenticToolPolicy,
		conversationId?: string
	): Promise<{ messages: ApiChatMessageData[]; tools: OpenAIToolDefinition[] }> {
		const tools = await this.toolsFor(toolPolicy, conversationId);

		return {
			messages: tools.length > 0 ? (toAgenticMessages(messages) as ApiChatMessageData[]) : messages,
			tools
		};
	}

	resolveContinue(conversationId: string, shouldContinue: boolean): void {
		this.gates.resolveContinue(conversationId, shouldContinue);
	}

	resolvePermission(conversationId: string, decision: ToolPermissionDecision): void {
		this.gates.resolvePermission(conversationId, decision);
	}

	async runAgenticFlow(params: AgenticFlowParams): Promise<AgenticFlowResult> {
		const {
			callbacks,
			conversationId,
			flowRootMessageId,
			messages,
			options = {},
			signal,
			toolPolicy
		} = params;

		// Clear any pending permissions/continue requests for this conversation when starting a new flow
		this.gates.clear(conversationId);
		signedInFirstUse.noteUser(conversationId, typedUserText(messages)); // what the person typed, for the card "Use your signed-in browser?"

		const agenticConfig = this.getConfig(settingsStore.config);
		const tools = await this.toolsFor(toolPolicy, conversationId);

		if (tools.length === 0) {
			return { handled: false };
		}

		const hasMcpServers = conversationsStore.preferences.policyEnabledServerIds().length > 0;

		console.log(`[AgenticStore] Starting agentic flow with ${tools.length} tools`);

		const normalizedMessages: ApiChatMessageData[] = await ChatService.normalizeMessagesForApi(
			messages,
			options.model
		);

		this.updateSession(conversationId, {
			currentTurn: 0,
			flowRootMessageId: flowRootMessageId ?? null,
			isRunning: true,
			lastError: null,
			liveLlm: null,
			startedAt: Date.now(),
			toolCallStartedAt: {},
			totalToolCalls: 0
		});

		if (hasMcpServers) mcpStore.acquireConnection();

		try {
			await this.executeAgenticLoop({
				agenticConfig,
				callbacks,
				conversationId,
				messages: normalizedMessages,
				options,
				signal,
				tools
			});

			return { handled: true };
		} catch (error) {
			const normalizedError = error instanceof Error ? error : new Error(String(error));

			this.updateSession(conversationId, { lastError: normalizedError });
			callbacks.onError?.(normalizedError);

			return { error: normalizedError, handled: true };
		} finally {
			this.updateSession(conversationId, {
				flowRootMessageId: null,
				isRunning: false,
				liveLlm: null,
				startedAt: null,
				toolCallStartedAt: {}
			});

			if (hasMcpServers) {
				await mcpStore
					.releaseConnection()
					.catch((err: unknown) =>
						console.warn('[AgenticStore] Failed to release MCP connection:', err)
					);
			}
		}
	}

	/**
	 * The private files of the chat store this server tool call would reach (empty: none). What a chat may touch inside the store's folder
	 * is the store's own list (me/, this chat's folder, its workspace's notes: `GET /api/memory?conv=`); the page builds no path of that
	 * folder itself. Another chat's folder, another workspace's notes and the store's files are refused.
	 */
	private async blockedPrivate(conversationId: string, toolCall: ToolCall): Promise<string[]> {
		if (toolsStore.getToolSource(toolCall.function.name) !== ToolSource.SERVER) return [];

		const root = dataDir();

		if (!root) return [];

		await ensureLearningMemory(conversationId); // the store's list for this chat (held; a no-op when it is already loaded)

		const { aliases, allowed } = learningPrivateScope(conversationId);
		const folder = await this.cwdFor(conversationId);

		return blockedPrivatePaths(toolCall.function.name, toolCall.function.arguments, {
			aliases,
			allowed,
			dataDir: root,
			folder: folder ?? null,
			home: await toolsStore.resolveServerHome(),
			storeAddress: new URL(STORE_URL).host
		});
	}

	private blockedResult(
		conversationId: string,
		toolName: string,
		blocked: string[],
		reason = ''
	): ToolResult {
		logEvent(reason ? 'tool.blocked_unkept' : 'tool.blocked_private', conversationId, {
			paths: blocked,
			tool: toolName
		});

		return {
			content: reason
				? `${toolName === BuiltInTool.SERVER_WRITE_FILE || toolName === BuiltInTool.SERVER_EDIT_FILE ? 'Not written' : 'Not run'}: ${reason}`
				: `Blocked: ${blocked.join(', ')} is private to the chat app (it holds other chats). You may use this chat's own saved files and the notes your instructions name (yours, your project's, and this chat's). Do not try another way around this.`,
			details: [],
			durationMs: 0,
			isError: true,
			parts: []
		};
	}

	private buildAttachmentName(mimeType: string, index: number): string {
		const extension = mimeType.startsWith(MimeTypePrefix.AUDIO)
			? (AUDIO_MIME_TO_EXTENSION[mimeType] ?? DEFAULT_AUDIO_EXTENSION)
			: (IMAGE_MIME_TO_EXTENSION[mimeType] ?? DEFAULT_IMAGE_EXTENSION);

		return `${MCP_ATTACHMENT_NAME_PREFIX}-${Date.now()}-${index}.${extension}`;
	}

	/** This chat's "Allow for this chat" sites, or undefined: none, or the run-code level changed since they were given (they are dropped then). */
	private chatGrantsFor(conversationId: string): Set<string> | undefined {
		const held = this.signedInChatGrants.get(conversationId);

		if (held && held.epoch !== connectorPermissions.codeEpoch) {
			this.signedInChatGrants.delete(conversationId);

			return undefined;
		}

		return held?.sites;
	}

	/**
	 * Where this chat's tools work: the folder chosen for it, else a folder of its own. Never the folder
	 * llama-server happens to run in.
	 */
	private async cwdFor(conversationId: string): Promise<string | undefined> {
		const conversation =
			conversationsStore.activeConversation?.id === conversationId
				? conversationsStore.activeConversation
				: conversationsStore.conversations.find((c) => c.id === conversationId);

		return conversation?.cwd ?? (await chatFolderFor(conversationId)) ?? undefined;
	}

	/**
	 * Run a tool call where its source runs it: on llama-server, in the
	 * browser or on an MCP server. Throws when the call fails.
	 */
	private async dispatchTool(params: {
		/** the site the person approved for a signed-in browser call: the desktop refuses the call if the page is on another site by then */
		approvedHost?: string;
		callbacks: AgenticFlowCallbacks;
		context: ToolContext;
		conversationId: string;
		/** what the person agreed to on a board card (services/board-gate.ts) */
		boardGrant?: BoardGrant;
		/** one object per assistant run (made in runAgenticFlow): not the abort controller, which the chat keeps across runs, and not the per-call signal */
		runKey?: object;
		effectiveModel: string;
		/** the visible browser is not usable for this open (Blocked): it runs in the background browser */
		fallbackWhy?: FallbackWhy;
		/** the folder the store judged this call from (guard.folder): a judged call runs from it, never from a second look at the chat's folder */
		judgedFolder?: string;
		/** the folders the person approved for this call in the outside card (the fence may write there, for this command only) */
		once: string[];
		toolCall: ToolCall;
	}): Promise<ToolExecutionResult> {
		const { approvedHost, context, conversationId, effectiveModel, toolCall } = params;
		const { signal } = context;
		const toolName = toolCall.function.name;
		const toolSource = toolsStore.getToolSource(toolName);

		// The shell runs inside the store's fence, never on llama-server (which no longer serves it, except in a container runtime, where it is the container's):
		// the folders the person approved for this call travel with it, and nothing falls back to an unfenced run.
		if (toolName === BuiltInTool.SERVER_EXEC_SHELL_COMMAND && fencedShellActive()) {
			const args = this.parseToolArguments(toolCall.function.arguments);

			let live = '';

			try {
				const shell = await ShellService.executeShell(
					{
						background: args.background === true ? true : undefined,
						command: typeof args.command === 'string' ? args.command : '',
						timeout: typeof args.timeout === 'number' ? args.timeout : undefined
					},
					conversationId,
					params.once,
					signal,
					(piece) => {
						// the output shows live in the call's row; only the last part is kept in the page (the model gets the store's cut result)
						live = (live + piece).slice(-LIVE_SHELL_CHARS);
						context.update(live);
					},
					// the command is running: its row can now move it to the background
					(jobId) => backgroundTasksStore.attach(conversationId, toolCall.id, jobId)
				);

				// the output may be a stranger's file (a download), whether or not the command failed: fenced as data (utils/download-fence.ts)
				return await fenceToolResult(
					toolName,
					args,
					await this.cwdFor(conversationId),
					shell,
					(path) => downloadHosts(conversationId, path, signal)
				);
			} finally {
				backgroundTasksStore.forget(toolCall.id);
			}
		}

		if (toolSource === ToolSource.SERVER) {
			const args = this.parseToolArguments(toolCall.function.arguments);
			// a file call runs from the folder the store judged it from; with none, it does not run (the guard and the tool must not use two folders)
			const cwd =
				params.judgedFolder ??
				(JUDGED_TOOLS.includes(toolName) ? undefined : await this.cwdFor(conversationId));

			if (cwd === undefined && JUDGED_TOOLS.includes(toolName)) {
				const writes =
					toolName === BuiltInTool.SERVER_WRITE_FILE || toolName === BuiltInTool.SERVER_EDIT_FILE;

				return {
					content: `${writes ? 'Not written' : 'Not run'}: ${unansweredReason(toolName)}`,
					isError: true
				};
			}

			const read = await ToolsService.executeTool(toolName, args, signal, cwd, conversationId);

			// a read of a downloaded file, and shell output that may hold one, is a stranger's text: it comes back fenced as data (utils/download-fence.ts, C-359)
			return fenceToolResult(toolName, args, cwd, read, (path) =>
				downloadHosts(conversationId, path, signal)
			);
		}

		if (toolSource === ToolSource.BROWSER) {
			const args = this.parseToolArguments(toolCall.function.arguments);

			if (toolName === BuiltInTool.BROWSER_GET_DATETIME) return executeGetDatetimeTool();

			if (toolName === BuiltInTool.SERVER_GET_INFO) return executeBrowserInfoTool();

			if (toolName === BuiltInTool.BROWSER_SEARCH_CHATS) {
				return SearchChatsService.executeTool(args, conversationId, signal);
			}

			if (toolName === BuiltInTool.BROWSER_READ_MEDIA) {
				return ReadMediaService.executeTool(
					args,
					{
						audio: modelsStore.props.modelSupportsAudio(effectiveModel),
						vision: modelsStore.props.modelSupportsVision(effectiveModel)
					},
					signal,
					conversationsStore.activeConversation?.cwd
				);
			}

			if ((COMPUTER_TOOLS as readonly string[]).includes(toolName)) {
				return executeComputerTool(toolName as ComputerToolName, args, conversationId);
			}

			if ((GOOGLE_TOOLS as readonly string[]).includes(toolName)) {
				return executeGoogleTool(toolName as GoogleToolName, args, conversationId, signal);
			}

			if ((WEB_TOOLS as readonly string[]).includes(toolName)) {
				return executeWebTool(toolName as WebToolName, args, conversationId, signal);
			}

			if (toolName === COMPACT_TOOL) {
				// the next model call of this run summarizes its older part (MidRunCompactor.requestCompaction)
				this.midRun.requestCompaction(conversationId);

				return { content: compactToolReply(), isError: false };
			}

			if ((OUTPUT_TOOLS as readonly string[]).includes(toolName)) {
				return executeOutputTool(args, conversationId, signal);
			}

			if (isBoardTool(toolName)) {
				return executeBoardTool(toolName, toolCall.function.arguments, conversationId, {
					grant: params.boardGrant,
					run: params.runKey,
					signal
				});
			}

			if ((NOTEBOOK_TOOLS as readonly string[]).includes(toolName)) {
				return executeNotebookTool(toolName as NotebookToolName, args, conversationId, signal);
			}

			if ((TASK_TOOLS as readonly string[]).includes(toolName)) {
				return executeTaskTool(toolName as TaskToolName, args, conversationId, signal);
			}

			if ((SCHEDULE_TOOLS as readonly string[]).includes(toolName)) {
				return executeScheduleTool(toolName as ScheduleToolName, args, conversationId, signal);
			}

			if ((BROWSER_TOOLS as readonly string[]).includes(toolName)) {
				return executeBrowserTool(
					toolName as BrowserToolName,
					args,
					conversationId,
					signal,
					approvedHost,
					params.fallbackWhy
				);
			}

			if (SANDBOX_MACHINE_TOOLS.includes(toolName)) {
				return executeSandboxMachineTool(toolName, args, conversationId, signal);
			}

			return SandboxService.executeTool(toolName, args, signal);
		}

		const mcpCall: MCPToolCall = {
			function: { arguments: toolCall.function.arguments, name: toolName },
			id: toolCall.id
		};
		const executionResult = await mcpStore.executeTool(mcpCall, signal);

		return { content: executionResult.content, isError: false };
	}

	/**
	 * Run the harness and turn its events into the flow's callbacks and the
	 * session state the UI reads.
	 */
	private async executeAgenticLoop(params: {
		conversationId: string;
		messages: ApiChatMessageData[];
		options: AgenticFlowOptions;
		tools: ReturnType<typeof toolsStore.getEnabledToolsForLLM>;
		agenticConfig: AgenticConfig;
		callbacks: AgenticFlowCallbacks;
		signal?: AbortSignal;
	}): Promise<void> {
		const { agenticConfig, callbacks, conversationId, messages, options, signal, tools } = params;
		const {
			createAssistantMessage,
			createToolResultMessage,
			onAssistantTurnComplete,
			onChunk,
			onCompletionId,
			onFlowComplete,
			onModel,
			onReasoningChunk,
			onTimings,
			onToolCallsStreaming,
			onTurnComplete,
			updateToolResultMessage
		} = callbacks;
		// the task's wall time, waits included, is stamped on every timings the run reports
		const startedAt = this.sessions.get(conversationId)?.startedAt ?? Date.now();
		const effectiveModel = options.model || modelsStore.models[0]?.model || '';
		const harness = createHarness(this.inferenceClient(options, conversationId));
		// this run's own key (what board_show counts "once per run" by): a new object for every run, however long the chat's abort controller lives
		const runKey: object = {};
		const harnessTools: Tool[] = tools.map((definition) => ({
			definition,
			execute: (toolCall, context) =>
				this.executeTool({
					callbacks,
					context,
					conversationId,
					effectiveModel,
					runKey,
					toolCall
				})
		}));
		// result messages of streaming tools, created while the tool runs, by tool call id
		const streamedResults = new SvelteMap<string, { content: string; messageId: string }>();

		// a fresh guard for this run: it watches for the same call going round and round
		this.loopGuards.set(conversationId, new LoopGuard());
		this.memoryBudgets.set(conversationId, new MemoryBudget());
		this.publishMemoryUsage(conversationId);
		this.midRun.reset(conversationId);
		await this.takeBackSavedState(conversationId, messages);
		this.loopStopped.delete(conversationId);
		this.signedInRejected.delete(conversationId);
		const events = harness.run(toAgenticMessages(messages) as Message[], harnessTools, signal, {
			interrupted: () =>
				this.gates.hasPendingSteeringMessage(conversationId) ||
				this.loopStopped.has(conversationId),
			maxTurns: agenticConfig.maxTurns,
			onTurnLimit: async () => {
				// Turn limit reached - ask user whether to continue
				const shouldContinue = await this.gates.requestContinue(conversationId, signal);

				// Yield to allow Svelte to flush the UI update
				await new Promise((r) => setTimeout(r, 0));

				return shouldContinue;
			},
			toolTimeoutMs: (call) =>
				toolTimeoutMs(call.function.name, toolsStore.getToolSource(call.function.name))
		});

		let totalToolCallCount = 0;
		let lastStreamingToolCallName = '';
		let lastStreamingToolCallArgsLength = 0;

		for await (const event of events) {
			switch (event.type) {
				case HarnessEventType.TURN_START:
					this.updateSession(conversationId, { currentTurn: event.turn });
					lastStreamingToolCallName = '';
					lastStreamingToolCallArgsLength = 0;

					// the caller created the first turn's assistant message
					if (event.turn > 1 && createAssistantMessage) await createAssistantMessage();

					break;

				case HarnessEventType.TEXT:
					onChunk?.(event.delta);

					break;

				case HarnessEventType.REASONING:
					onReasoningChunk?.(event.delta);

					break;

				case HarnessEventType.TOOL_CALL_DELTA: {
					onToolCallsStreaming?.(event.toolCalls);

					const streamingCall = event.toolCalls[0]?.function;

					if (streamingCall) {
						const name = streamingCall.name || '';
						const args = streamingCall.arguments || '';
						const argsLengthBucket = Math.floor(args.length / 100);

						if (
							name !== lastStreamingToolCallName ||
							argsLengthBucket !== lastStreamingToolCallArgsLength
						) {
							lastStreamingToolCallName = name;
							lastStreamingToolCallArgsLength = argsLengthBucket;
							this.updateSession(conversationId, {
								streamingToolCall: { arguments: args, name }
							});
						}
					}

					break;
				}

				case HarnessEventType.TIMINGS:
					onTimings?.(event.timings, event.progress);

					// completed turns + in-flight turn live counts
					if (event.llm) this.updateSession(conversationId, { liveLlm: event.llm });

					break;

				case HarnessEventType.MODEL:
					onModel?.(event.model);

					break;

				case HarnessEventType.COMPLETION_ID:
					onCompletionId?.(event.id);

					break;

				case HarnessEventType.MESSAGE:
					this.updateSession(conversationId, { streamingToolCall: null });

					if (event.toolCalls && !event.final) {
						totalToolCallCount += event.toolCalls.length;
						this.updateSession(conversationId, { totalToolCalls: totalToolCallCount });
					}

					await onAssistantTurnComplete?.(
						event.content,
						event.reasoning,
						withTotalTime(event.timings, startedAt),
						event.toolCalls
					);

					break;

				case HarnessEventType.TOOL_CALL: {
					const started = this.sessions.get(conversationId)?.toolCallStartedAt ?? {};

					this.updateSession(conversationId, {
						toolCallStartedAt: { ...started, [event.toolCall.id]: Date.now() }
					});

					break;
				}

				case HarnessEventType.TOOL_UPDATE: {
					if (!createToolResultMessage || !updateToolResultMessage) break;

					const streamed = streamedResults.get(event.toolCall.id);

					if (streamed) {
						streamed.content = event.content;
						await updateToolResultMessage(streamed.messageId, event.content);
					} else {
						const message = await createToolResultMessage(
							event.toolCall.id,
							event.content,
							undefined,
							conversationsStore.activeConversation?.cwd
						);

						streamedResults.set(event.toolCall.id, {
							content: event.content,
							messageId: message.id
						});
					}

					break;
				}

				case HarnessEventType.TOOL_RESULT: {
					const { content } = event.result;
					const attachments = (event.result.details as DatabaseMessageExtra[] | undefined) ?? [];
					const extras = attachments.length > 0 ? attachments : undefined;
					const streamed = streamedResults.get(event.toolCall.id);

					if (streamed) {
						// the message already shows the streamed output: rewrite it only when the result differs
						if (extras || content !== streamed.content) {
							await updateToolResultMessage?.(streamed.messageId, content, extras);
						}
					} else if (createToolResultMessage) {
						// the extras go in with the message: appending them again would show each image twice
						await createToolResultMessage(event.toolCall.id, content, extras);
					}

					break;
				}

				case HarnessEventType.TURN_END:
					onTurnComplete?.(withTotalTime(event.timings, startedAt));

					break;

				case HarnessEventType.DONE:
					// the run finished: its summary is of no use to the next one (stubbed results stay: the prefix the server cached keeps them)
					if (this.midRun.active(conversationId))
						void this.midRunSaved.saveCompaction(conversationId, null);

					onFlowComplete?.(withTotalTime(event.timings, startedAt));

					break;

				case HarnessEventType.ERROR:
					onFlowComplete?.(withTotalTime(event.timings, startedAt));

					throw event.error;
			}
		}
	}

	/**
	 * A tool of the harness: the permission gate, then the call, then the
	 * result with its media taken out of the text.
	 */
	private async executeTool(params: {
		callbacks: AgenticFlowCallbacks;
		context: ToolContext;
		conversationId: string;
		effectiveModel: string;
		runKey?: object;
		toolCall: ToolCall;
	}): Promise<ToolResult> {
		const { callbacks, context, conversationId, effectiveModel, toolCall } = params;
		const toolName = toolCall.function.name;
		const serverLabel = toolsStore.getToolServerLabel(toolName);
		// The chat store's private files (other chats, the database) are never reachable: no card.
		const blocked = await this.blockedPrivate(conversationId, toolCall);

		if (blocked.length) return this.blockedResult(conversationId, toolName, blocked);

		// The same call, giving the same answer, again and again: not asked about, not run.
		const verdict = this.loopGuards
			.get(conversationId)
			?.check(toolName, toolCall.function.arguments) ?? { action: 'run' as const };

		if (verdict.action !== 'run') {
			logEvent(verdict.action === 'stop' ? 'loop.stopped' : 'loop.blocked', conversationId, {
				tool: toolName,
				...(verdict.action === 'block' ? { times: verdict.times } : {})
			});

			if (verdict.action === 'stop') {
				this.loopStopped.add(conversationId);
				toast.warning(
					'Stopped: the model kept repeating the same call. Send a message to steer it.'
				);
			}

			return {
				content: REPEAT_BLOCKED_MESSAGE(toolName, verdict.action === 'block' ? verdict.times : 3),
				details: [],
				durationMs: 0,
				isError: true,
				parts: []
			};
		}

		// The store looks where the call really leads (links, .., ~, case) and whether the folder is still there.
		const guard = await this.guardCall(conversationId, toolCall);

		if (guard.blocked.length) {
			return this.blockedResult(conversationId, toolName, guard.blocked, guard.reason);
		}

		if (guard.folderGone) {
			logEvent('tool.folder_gone', conversationId, {
				status: guard.folderGone.status,
				tool: toolName
			});
			void folderState.refreshChat(conversationId, guard.folderGone.folder);

			return {
				content: `${folderProblemText(guard.folderGone.status, guard.folderGone.folder)} The person was told at the top of the chat and can choose another folder there. Do not retry; tell them in one sentence that the folder is not available.`,
				details: [],
				durationMs: 0,
				isError: true,
				parts: []
			};
		}

		// The stored notes (the summary tree) may be read only so much per question, counted only for a call the guard let through: the third note, or a second exact-words lookup, is refused.
		const overBudget = this.memoryBudgets
			.get(conversationId)
			?.charge(toolName, toolCall.function.arguments);

		this.publishMemoryUsage(conversationId);

		if (overBudget) {
			logEvent('memory.budget_used', conversationId, { tool: toolName });

			return { content: overBudget, details: [], durationMs: 0, isError: true, parts: [] };
		}

		// A connector's tool (an MCP server's, or a Google one) follows its own setting in Connectors, read fresh from the store now: Blocked is
		// refused (even when this chat froze its list before the block), Needs approval asks every time, Always allow does not ask.
		const connectorTarget = toolsStore.permissionTarget(toolName);
		// The signed-in browser (a page opened with where="app", or an app-N tab) has the same three settings, under its own source; a rejection
		// ends its use for the rest of this run.
		const isBrowserTool =
			!connectorTarget && (BROWSER_TOOLS as readonly string[]).includes(toolName);
		const signedInArgs = isBrowserTool ? argsOfCall(toolCall.function.arguments) : {};

		// a browser call whose arguments cannot be read is refused here (it would otherwise skip the gate below)
		if (isBrowserTool && signedInArgs === null) {
			return { content: UNREADABLE_ARGS, details: [], durationMs: 0, isError: true, parts: [] };
		}

		const signedInPlain = isBrowserTool
			? signedInUse(
					toolName,
					signedInArgs,
					await appTabUrl(signedInArgs?.tab, context.signal, conversationId)
				)
			: null;
		const plainCall: SignedInDecision | null = signedInPlain
			? this.signedInRejected.has(conversationId)
				? { action: 'refuse', message: SIGNED_IN_REJECTED }
				: decideSignedIn(
						await connectorPermissions.check(
							SIGNED_IN_SOURCE,
							toolName,
							groupOfKind(signedInPlain.kind),
							context.signal,
							true
						),
						signedInPlain,
						this.chatGrantsFor(conversationId)
					)
			: null;
		// "Use your signed-in browser?": a page open that Always allow would run silently asks first, and its answers are settled below (services/browser-choice-gate.ts)
		const { decision: signedInCall, use: signedIn } = gateFirstUse(
			toolName,
			signedInArgs,
			signedInPlain,
			plainCall,
			conversationId
		);
		const ownCall: CallDecision | null = connectorTarget
			? decideCall(
					await connectorPermissions.check(
						connectorTarget.source,
						connectorTarget.tool,
						connectorTarget.unknown,
						context.signal
					),
					toolName,
					await connectorsStore.approvesInResult(connectorTarget.source, connectorTarget.tool)
				)
			: signedInCall;
		// the whiteboard's calls may ask more than their own level says (an edit of the person's own shapes, a removal as it is when the card is shown): services/board-gate.ts
		const boardGate =
			isBoardTool(toolName) && ownCall
				? await gateBoardCall(
						toolName,
						toolCall.function.arguments,
						conversationId,
						ownCall,
						context.signal
					)
				: null;
		// a page OPEN (where="app") that has no signed-in browser to use (no desktop bridge, or Blocked) goes to the background browser, with no card (services/browser-fallback.ts)
		const blockedOpen = openFallbackBeforeAsk(toolName, signedInArgs, signedInCall);
		const connectorCall: CallDecision | null = blockedOpen ? null : (boardGate?.call ?? ownCall);

		if (connectorCall?.action === 'refuse') {
			logEvent(signedIn ? 'tool.signed_in_refused' : 'tool.connector_blocked', conversationId, {
				tool: toolName
			});

			return {
				content: connectorCall.message,
				details: [],
				durationMs: 0,
				isError: true,
				parts: []
			};
		}

		// How much to ask is a setting (see tool-approval.ts). Server and browser tools are covered; a connector's tool follows its own setting above.
		const outside = guard.outside;
		const covered = toolsStore.getToolSource(toolName) !== ToolSource.MCP;
		// no fence around this shell: the fence answered 503 on this Mac, or llama-server serves the shell itself (host or container, the page cannot tell).
		// It asks every time, at every level, with no "always allow"
		const unfencedShell =
			toolName === BuiltInTool.SERVER_EXEC_SHELL_COMMAND &&
			((fencedShellActive() && shellFenceUnavailable()) || servedShellActive());
		const plan = connectorCall
			? outside
				? 'outside-card'
				: connectorCall.action === 'run'
					? 'auto'
					: 'normal'
			: covered
				? approvalPlan(
						normalizeApproval(settingsStore.config.toolApproval),
						Boolean(outside),
						unfencedShell
					)
				: 'normal';

		let permission: ToolPermissionDecision;
		let chosenBackground: FallbackWhy | undefined;

		// folders the store now keeps as always-allowed: the fence's `once` list carries only the others
		const rememberedDirs: string[] = [];

		// a call that runs with no card ran on the saved level, or on this chat's grant (decideSignedIn says which)
		let signedInHow: 'once' | 'chat' | 'always' | 'setting' | null =
			signedIn && signedInCall?.action === 'run' && !connectorTarget ? signedInCall.by : null;

		if (signedIn && signedInHow)
			logEvent(
				signedInHow === 'chat' ? 'tool.signed_in_chat_used' : 'tool.signed_in_setting',
				conversationId,
				{ host: signedIn.host, kind: signedIn.kind, tool: toolName }
			);

		if (plan === 'auto') {
			permission = ToolPermissionDecision.ONCE;

			// leaving the folder without asking is the one thing worth a line in the run log
			if (outside)
				logEvent('tool.outside_auto', conversationId, { paths: outside.paths, tool: toolName });
		} else {
			// a board card says what would change on the board, by name (services/board-gate.ts)
			const question = connectorCall?.action === 'ask' ? boardGate?.question : undefined;
			// the person deciding is not the tool being slow: the call's time limit waits
			const resumeClock = context.pauseTimeout();

			try {
				permission = await this.gates.requestPermission(
					conversationId,
					toolName,
					serverLabel,
					toolCall.id,
					context.signal,
					plan === 'outside-card' ? (outside ?? undefined) : undefined,
					connectorCall?.action === 'ask' || unfencedShell,
					signedIn && connectorCall?.action === 'ask' ? signedIn : undefined,
					question,
					connectorCall?.action === 'ask' && boardGate?.offersRemovals === true
				);
			} finally {
				resumeClock();
			}

			// "Allow removals in this chat": the whiteboard's gate decides whether this answer starts the grant (services/board-gate.ts); anywhere else it is Allow once
			permission = settleBoardAnswer(
				boardGate,
				permission,
				conversationId,
				conversationsStore.activeConversation?.id ?? null
			);

			if (signedIn && connectorCall?.action === 'ask') {
				const first = settleFirstUse(
					signedIn,
					permission,
					conversationId,
					conversationsStore.activeConversation?.id ?? null
				);

				logEvent(
					first
						? firstUseEvent(first)
						: permission === ToolPermissionDecision.DENY
							? 'tool.signed_in_rejected'
							: permission === ToolPermissionDecision.ALWAYS
								? 'tool.signed_in_always'
								: permission === ToolPermissionDecision.ALWAYS_EVERYTHING
									? 'tool.signed_in_everything'
									: permission === ToolPermissionDecision.ALLOW_CHAT
										? 'tool.signed_in_chat'
										: 'tool.signed_in_once',
					conversationId,
					{ host: signedIn.host, kind: signedIn.kind, tool: toolName }
				);

				if (first) {
					permission = first.permission;
					signedInHow = first.how;
					chosenBackground = first.fallbackWhy;
				} else if (permission === ToolPermissionDecision.DENY) {
					this.signedInRejected.add(conversationId); // nothing of it is used again in this run, and the model is told so

					return {
						content: SIGNED_IN_REJECTED,
						details: [],
						durationMs: 0,
						isError: true,
						parts: []
					};
				}

				if (permission === ToolPermissionDecision.ALLOW_CHAT) {
					// for THIS chat and THIS site only (a card offers it for running code on a named site; anything else is just this call)
					permission = ToolPermissionDecision.ONCE;
					signedInHow = 'once';

					if (signedIn.kind === 'code' && chatGrantKey(signedIn.host) !== '') {
						const sites = this.chatGrantsFor(conversationId) ?? new SvelteSet<string>();

						sites.add(chatGrantKey(signedIn.host));
						this.signedInChatGrants.set(conversationId, {
							epoch: connectorPermissions.codeEpoch,
							sites
						});
						signedInHow = 'chat';
					}
				} else if (permission === ToolPermissionDecision.ALWAYS_EVERYTHING) {
					permission = ToolPermissionDecision.ONCE;
					signedInHow = 'always';

					// the one switch: reading, acting and running code on every signed-in site, until the person turns it off
					try {
						await putPermissions(SIGNED_IN_SOURCE, { everything: true }, context.signal);
						void connectorPermissions.refresh();
					} catch (error) {
						toast.warning(`Allowed this time only. ${describeError(error)}`);
						signedInHow = 'once';
					}
				} else if (permission === ToolPermissionDecision.ALWAYS) {
					permission = ToolPermissionDecision.ONCE;
					signedInHow = 'always';

					// the store keeps the setting; if it refuses, this call still runs because the person said yes to it
					try {
						// only what the card said it covers: reading for a read card, opening and acting for the others, the code level alone for running code
						await putPermissions(SIGNED_IN_SOURCE, alwaysChange(signedIn.kind), context.signal);
						void connectorPermissions.refresh();
					} catch (error) {
						toast.warning(`Allowed this time only. ${describeError(error)}`);
						signedInHow = 'once';
					}
				} else if (!first) {
					signedInHow = 'once';
				}
			}

			if (plan === 'outside-card' && outside) {
				logEvent(
					permission === ToolPermissionDecision.DENY
						? 'tool.outside_denied'
						: permission === ToolPermissionDecision.ALWAYS_FOLDER
							? 'tool.outside_always'
							: 'tool.outside_allowed',
					conversationId,
					{ dirs: outside.dirs, paths: outside.paths, tool: toolName }
				);

				if (permission === ToolPermissionDecision.ALWAYS_FOLDER) {
					permission = ToolPermissionDecision.ONCE;

					// the store keeps the decision; if it refuses, this call still runs because the person said yes to it
					for (const dir of outside.canRemember ? outside.dirs : []) {
						const refused = await allowFolder(outside.folder, dir, conversationId);

						if (refused) toast.warning(`Allowed this time only. ${refused}`);
						else rememberedDirs.push(dir);
					}

					void projectsStore.refresh(); // the folder is attached now: a lone chat with a folder is a project (workspace_ops.py)
				}
			}
		}

		// Yield to allow Svelte to flush the UI update (hide permission dialog)
		await new Promise((r) => setTimeout(r, 0));

		throwIfAborted(context.signal);

		// the folders approved for this one call (the shell's fence may write there, only for this command)
		// ONLY from a card the person answered for this call: the automatic level shows no card, so nothing is approved
		const shellOnce =
			outside && plan === 'outside-card' && permission !== ToolPermissionDecision.DENY
				? outside.dirs.filter((dir) => !rememberedDirs.includes(dir))
				: [];
		// the time waiting for permission does not count
		const toolStartTime = performance.now();

		let execution: ToolExecutionResult;

		// mark the session: the renderer of a tool that shows its output while it runs (none does today) can switch to live mode.
		this.updateSession(conversationId, { executingToolCallId: toolCall.id });

		try {
			execution =
				permission === ToolPermissionDecision.DENY
					? { content: 'Tool execution was denied by the user.', isError: true }
					: await this.dispatchTool({
							approvedHost: signedIn && !blockedOpen ? signedIn.host : undefined,
							boardGrant: boardGate?.grant,
							callbacks,
							context,
							conversationId,
							effectiveModel,
							fallbackWhy: blockedOpen ?? chosenBackground,
							judgedFolder: guard.folder,
							once: shellOnce,
							runKey: params.runKey,
							toolCall
						});
		} catch (error) {
			if (isAbortError(error)) throw error;

			execution = {
				content: `Error: ${error instanceof Error ? error.message : String(error)}`,
				isError: true
			};
		} finally {
			this.updateSession(conversationId, { executingToolCallId: null });
		}

		const durationMs = performance.now() - toolStartTime;
		// the chat shows what was approved: one line first, which the model reads too
		const approved =
			signedIn && signedInHow && !execution.fallback
				? `${approvedNote(signedInHow, signedIn)}\n`
				: '';
		const { attachments, cleanedResult } = this.extractBase64Attachments(
			`${approved}${execution.content}`
		);

		this.loopGuards
			.get(conversationId)
			?.record(toolName, toolCall.function.arguments, cleanedResult);

		if (execution.isError) {
			this.memoryBudgets.get(conversationId)?.refund(toolName, toolCall.function.arguments);
			this.publishMemoryUsage(conversationId);
		}

		return {
			content: cleanedResult,
			details: attachments,
			durationMs,
			isError: execution.isError,
			parts: await toolResultMediaParts(
				attachments,
				{
					audio: modelsStore.props.modelSupportsAudio(effectiveModel),
					vision: modelsStore.props.modelSupportsVision(effectiveModel)
				},
				settingsStore.getConfig(SETTINGS_KEYS.MAX_IMAGE_RESOLUTION)
			)
		};
	}

	private extractBase64Attachments(result: string): {
		cleanedResult: string;
		attachments: DatabaseMessageExtra[];
	} {
		if (!result.trim()) {
			return { attachments: [], cleanedResult: result };
		}

		const lines = result.split(NEWLINE);
		const attachments: DatabaseMessageExtra[] = [];

		let attachmentIndex = 0;

		const cleanedLines = lines.map((line) => {
			const trimmedLine = line.trim();
			const match = trimmedLine.match(DATA_URI_BASE64_REGEX);

			if (!match) {
				return line;
			}

			const mimeType = match[1].toLowerCase();
			const base64Data = match[2];

			if (!base64Data) {
				return line;
			}

			attachmentIndex += 1;
			const name = this.buildAttachmentName(mimeType, attachmentIndex);

			if (mimeType.startsWith(MIME_TYPE_PREFIXES.IMAGE)) {
				attachments.push({ base64Url: trimmedLine, name, type: AttachmentType.IMAGE });

				return `[Attachment saved: ${name}]`;
			}

			if (mimeType.startsWith(MimeTypePrefix.AUDIO)) {
				// audio extras hold the bare base64, the input_audio part has no room for a data URI
				attachments.push({
					base64Data,
					mimeType,
					name,
					type: AttachmentType.AUDIO
				});

				return `[Attachment saved: ${name}]`;
			}

			return line;
		});

		return { attachments, cleanedResult: cleanedLines.join(NEWLINE) };
	}

	/**
	 * What the chat store says about one call that touches files: private files (blocked, whatever else is
	 * set), a folder that went away, or a path outside the opened folder that needs the person's answer.
	 * The store follows links, `..`, `~` and case the way the disk does and keeps the "always allow" list.
	 * FAIL CLOSED: if the store gives no verdict (down, 404, an error, slower than 10 s), a file tool, the media
	 * reader and the shell are refused, reads and searches too, with a folder open or not (guard-verdict.ts). The
	 * page's own text scan can not see links, so it is never a stand-in for the store on these.
	 */
	private async guardCall(conversationId: string, toolCall: ToolCall): Promise<GuardOutcome> {
		const name = toolCall.function.name;
		const judged =
			toolsStore.getToolSource(name) === ToolSource.SERVER ||
			name === BuiltInTool.BROWSER_READ_MEDIA;
		const folder = judged ? await this.cwdFor(conversationId) : undefined;

		let args: Record<string, unknown> = {};

		try {
			args = this.parseToolArguments(toolCall.function.arguments);
		} catch {
			/* the call itself will report unreadable arguments */
		}

		// No folder (the store did not hand out the chat's own, or is down) is not "clear": the store is asked anyway, and a call it gives no verdict on
		// is refused (guard-verdict.ts). The folder is left out and the store judges from the chat's own work folder.
		return judgeToolCall({
			ask: () => checkToolCall(conversationId, name, args, folder, toolCall.id),
			confine: settingsStore.config.confineToFolder !== false,
			folder,
			judged,
			name,
			scan: async () =>
				outsidePaths(name, toolCall.function.arguments, {
					// what the store says this chat may use inside its own folder (its notebook, episodes and notes, and its workspace's notes)
					extraRoots: learningPrivateScope(conversationId).allowed,
					folder: folder ?? '/',
					home: await toolsStore.resolveServerHome()
				})
		});
	}

	private inferenceClient(options: AgenticFlowOptions, conversationId: string): InferenceClient {
		// the first model call of a run answers the person; the calls after it read tool results (Model activity counts them apart)
		let calls = 0;
		// the messages the last call carried (after the mid-run summary), for `dropSentImages`
		let sent: ApiChatMessageData[] = [];

		return {
			stream: ({ messages, signal, tools }) => {
				const events = createAsyncQueue<InferenceEvent>();

				// before each model call: if the run has filled the window, its older part is summarized
				// (in this request only; the stored chat is untouched)
				const whole = messages as ApiChatMessageData[];
				// set once the reply has begun: a request the server refused as too big never got that far
				let started = false;
				const attemptSend = (prepared: ApiChatMessageData[], attempt: number): Promise<unknown> => {
					sent = prepared;

					return ChatService.sendMessage(
						prepared,
						{
							...options,
							onChunk: (chunk: string) => {
								started = true;
								events.push({ delta: chunk, type: InferenceEventType.TEXT });
							},
							onComplete: () => {
								/* Completion handled after sendMessage resolves */
							},
							onCompletionId: (id: string) =>
								events.push({ id, type: InferenceEventType.COMPLETION_ID }),
							onError: (error: Error) => {
								throw error;
							},
							onModel: (model: string) => events.push({ model, type: InferenceEventType.MODEL }),
							onReasoningChunk: (chunk: string) => {
								started = true;
								events.push({ delta: chunk, type: InferenceEventType.REASONING });
							},
							onTimings: (timings?: ChatMessageTimings, progress?: ChatMessagePromptProgress) => {
								// every reply teaches the token scale what the server really counted, so the next check of this run is not blind (C-468)
								calibrateFromReply(timings, sent, TOOL_DEFINITION_TOKENS);
								events.push({ progress, timings, type: InferenceEventType.TIMINGS });
							},
							onToolCallChunk: (serialized: string) => {
								try {
									events.push({
										toolCalls: JSON.parse(serialized),
										type: InferenceEventType.TOOL_CALLS
									});
								} catch {
									/* Ignore parse errors during streaming */
								}
							},
							// built once by `normalizeMessagesForApi` (the notes are in): the send builds nothing again
							requestReady: true,
							stream: true,
							tools,
							waitKind: calls++ === 0 ? 'send' : 'tool-step'
						},
						conversationId,
						signal
					).catch(async (error: unknown) => {
						// the server refused the request as too big: learn the real size, summarize and trim, send again (C-468)
						const overflow =
							started || attempt >= MAX_OVERFLOW_RETRIES ? null : readOverflow(error);

						if (!overflow) throw error;

						logEvent('context.overflow_retry', conversationId, {
							attempt: attempt + 1,
							promptTokens: overflow.promptTokens,
							window: overflow.contextTokens
						});

						const summarized = await this.midRun.prepare(
							conversationId,
							whole,
							retryTarget(overflow.contextTokens, attempt + 1) - TOOL_DEFINITION_TOKENS
						);
						const smaller = shrinkAfterOverflow(
							summarized,
							overflow,
							TOOL_DEFINITION_TOKENS,
							attempt + 1
						);

						if (!smaller && summarized === sent) throw error;

						return attemptSend(smaller ?? summarized, attempt + 1);
					});
				};

				this.midRun
					.prepare(conversationId, whole)
					.then((prepared) => attemptSend(prepared, 0))
					.then(
						() => {
							// a model that cannot see never got the pictures: the run's own history forgets them too, so its size estimates count what was sent
							if (options.model && !modelsStore.props.modelSupportsVision(options.model)) {
								dropSentImages(sent);
							}

							// the results the request stubbed are saved with the chat, so a reload stubs the same ones
							const stubbed = stubbedKeysIn(messages as ApiChatMessageData[]);

							if (stubbed.length > 0) void this.midRunSaved.saveStubs(conversationId, stubbed);

							events.close();
						},
						(error: unknown) => events.fail(error)
					);

				return events;
			}
		};
	}

	private parseToolArguments(args: string | Record<string, unknown>): Record<string, unknown> {
		if (typeof args === 'object') return args;

		const trimmed = args.trim();

		if (trimmed === '') return {};

		return JSON.parse(trimmed) as Record<string, unknown>;
	}

	private publishMemoryUsage(conversationId: string): void {
		const budget = this.memoryBudgets.get(conversationId);

		if (budget) this.memoryUsages.set(conversationId, budget.usage());
	}

	/**
	 * ChatService as the harness's inference client: one streamed completion
	 * per turn, its callbacks turned into events.
	 */
	/** A reload in the middle of a run: the chat's saved summary (if it still describes these messages) and stubbed results come back. Never throws. */
	private async takeBackSavedState(
		conversationId: string,
		messages: ApiChatMessageData[]
	): Promise<void> {
		const saved = await this.midRunSaved.load(conversationId);

		if (!saved) return;

		rememberStubs(saved.stubbed);

		if (
			saved.compaction &&
			this.midRun.restore(
				conversationId,
				toAgenticMessages(messages) as ApiChatMessageData[],
				saved.compaction
			)
		) {
			logEvent('compaction.midrun_restored', conversationId, {
				replaced: saved.compaction.replaced
			});
		}
	}

	/**
	 * The tools a flow under this policy offers the model, none when agentic
	 * is off. Server tools are fetched first: a disabled /tools endpoint stays
	 * disabled for the life of the server, so the tools panel is the only
	 * place that probes it again. Every settings-enabled MCP server is
	 * initialized, and the collection filters by the policy, so switching
	 * policies never re-initializes connections; a caller without a policy
	 * falls back to the global defaults.
	 */
	private async toolsFor(
		toolPolicy?: AgenticToolPolicy,
		conversationId?: string
	): Promise<OpenAIToolDefinition[]> {
		if (
			toolsStore.serverTools.length === 0 &&
			!toolsStore.loading &&
			!toolsStore.isToolsEndpointUnreachable
		) {
			await toolsStore.fetchServerTools();
		}

		if (!this.getConfig(settingsStore.config).enabled) return [];

		const disabledTools = new Set(toolPolicy?.disabledTools ?? toolsStore.disabledTools);
		const disabledToolCategories = new Set(
			toolPolicy?.disabledToolCategories ?? toolsStore.disabledToolCategories
		);

		if (conversationsStore.preferences.policyEnabledServerIds().length > 0) {
			const initialized = await mcpStore.ensureInitialized();

			if (!initialized) {
				console.log('[AgenticStore] MCP not initialized');
			}
		}

		// a chat whose board is saved (the Board tab is closed) is offered the board's tools too
		if (conversationId) await noteBoardChat(conversationId);

		return toolsStore.getEnabledToolsForLLM(disabledTools, disabledToolCategories, conversationId);
	}

	private updateSession(conversationId: string, update: Partial<AgenticSession>): void {
		const session = this.getSession(conversationId);

		this.sessions.set(conversationId, { ...session, ...update });
	}
}

export const agenticStore = new AgenticStore();
