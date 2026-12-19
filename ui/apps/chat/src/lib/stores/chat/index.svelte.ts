/**
 * chatStore - Chat lifecycle, streaming and message operations
 *
 * Owns the active conversation's chat state: sending messages, streaming
 * responses, editing/regeneration flows and per-conversation processing
 * activity. Composes the stream manager, message flows, activity ledger and
 * processing snapshot; persists through conversationsStore.
 *
 * Uses ChatService for the API layer and conversationsStore for persistence.
 */

import { apiOptionsFromSettings } from '@margin/agent-core';
import {
	COMPACTION,
	CWD_CLEARED_TEXT,
	SYSTEM_MESSAGE_PLACEHOLDER,
	TITLE_GENERATION
} from '#lib/constants/index.ts';
import {
	ErrorDialogType,
	MessageRole,
	MessageType,
	StreamConnectionState
} from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { chatFolderFor } from '#lib/services/chat-folder.ts';
import { DatabaseService } from '#lib/services/database.service.ts';
import { mergedEarlierNotes, requestMerge } from '#lib/services/episode-merge.ts';
import { saveEpisode, toEpisodeMessage } from '#lib/services/episodes.ts';
import { findFolders, transferFiles } from '#lib/services/folder-transfer.ts';
import {
	ensureLearningMemory,
	learningFolderText,
	learningMemoryText,
	refreshChatMemory
} from '#lib/services/learning-memory.ts';
import { syncNotebook } from '#lib/services/notebook.service.ts';
import { pinAsWeGo } from '#lib/services/pin-auto.service.ts';
import {
	addPin,
	type PinNote,
	readPins,
	removePin,
	takePinDelta
} from '#lib/services/pins.service.ts';
import { logEvent } from '#lib/services/runlog.ts';
import { describeError, reportStoreError } from '#lib/services/store-error.ts';
import { summarizeViaStore, SummaryError } from '#lib/services/summary.ts';
import { summaryInputLimit } from '#lib/services/summary-limit.ts';
import { reportModelFailure } from '#lib/services/systems.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
// direct imports between stores, not via the barrel, to avoid circular deps
import { agenticMode } from '#lib/stores/agentic-mode.svelte.ts';
import { chatActivityStore } from '#lib/stores/chat/activity.svelte.ts';
import { type ChatFlowsHost, ChatMessageFlows } from '#lib/stores/chat/flows.svelte.ts';
import { chatProcessingStore } from '#lib/stores/chat/processing.svelte.ts';
import { type ChatStreamHost, ChatStreamManager } from '#lib/stores/chat/streams.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { serverStore } from '#lib/stores/llama-server.svelte.ts';
import { mcpStore } from '#lib/stores/mcp/index.svelte.ts';
import { modelsStore } from '#lib/stores/models/index.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { AgenticToolPolicy } from '#lib/types/agentic.js';
import type {
	ApiChatMessageData,
	ChatMessageCompactionTimings,
	ChatMessagePromptProgress,
	ChatMessageTimings,
	ChatStreamCallbacks,
	DatabaseMessage,
	DatabaseMessageExtra,
	ErrorDialogState
} from '#lib/types/index.ts';
import { afterRecord, beforeRecord } from '#lib/utils/compaction-record.ts';
import { autoCompactFraction } from '#lib/utils/compaction-setting.ts';
import {
	describeTransfer,
	filesWrittenBy,
	parseTransferArgument
} from '#lib/utils/folder-transfer.ts';
import {
	appendNotes,
	canAppendNotes,
	canCompactMessages,
	compactionCut,
	compactionTokensBefore,
	estimateMessageTokens,
	filterByLeafNodeId,
	findMessageById,
	fitForSummary,
	reduceForSummary,
	formatCwdMessage,
	generateConversationTitle,
	getConversationModel,
	isAbortError,
	modelRecord,
	nextModelRecord,
	observeRealTokens,
	preserveWithinBudget,
	sliceAtLastCompaction,
	tokenScale
} from '#lib/utils/index.ts';
import { memoryLinks } from '#lib/utils/memory-page.ts';
import { isModelFailure } from '#lib/utils/model-health.ts';
import { goto } from '#lib/utils/navigation.ts';
import {
	addFact,
	listFacts,
	pendingFacts,
	pinsUsage,
	setPendingFacts,
	unpinTargets
} from '#lib/utils/pinned-facts.ts';
import { SvelteMap } from 'svelte/reactivity';
import { toast } from 'svelte-sonner';

class ChatStore implements ChatStreamHost, ChatFlowsHost {
	chatReasoningStates = new SvelteMap<string, boolean>();
	chatStreamingStates = new SvelteMap<
		string,
		{ response: string; messageId: string; model?: string | null }
	>();
	errorDialogState = $state<ErrorDialogState | null>(null);
	// true while the active conversation has a local pipe (send, attach or resume-wait)
	isLoading = $derived(this.activity.isLocal(conversationsStore.activeConversation?.id ?? ''));
	// true while the active conversation streams reasoning content but no visible content yet
	isReasoning = $derived(
		this.chatReasoningStates.get(conversationsStore.activeConversation?.id ?? '') ?? false
	);
	pendingEditMessageId = $state<string | null>(null);
	/** A system message written on the new-chat screen, stored with the conversation on its first send. */
	pendingSystemMessage = $state<string | null>(null);
	// resumable stream connection state for the active conversation
	// streaming -> bytes flowing normally, resuming -> waiting on /v1/stream reconnect, lost -> unrecoverable
	streamConnectionState = $state<StreamConnectionState>(StreamConnectionState.STREAMING);
	private abortControllers = new SvelteMap<string, AbortController>();
	private addFilesHandler: ((files: File[]) => void) | null = $state(null);
	/** Whether the size recorded before a compaction was an estimate, until its size after is recorded (then the pair is marked approximate if either is). */
	private compactionBeforeApproximate = new Map<string, boolean>();
	// message flows: edit, regenerate, continue, delete
	private flows = new ChatMessageFlows(this);
	private isEditModeActive = $state(false);
	/** Reactive: queued pending messages for non-agentic streaming */
	private pendingMessages = new SvelteMap<
		string,
		{ content: string; extras?: DatabaseMessageExtra[] }
	>();

	private preEncodeAbortController: AbortController | null = null;

	// server-side stream sessions: discovery, attach/replay, resume retry, remote sync
	private streams = new ChatStreamManager(this);

	/** Conv activity (local pipe / remote session), composed here. */
	get activity() {
		return chatActivityStore;
	}

	/** Processing state, composed here so consumers have a single chat scope. */
	get processing() {
		return chatProcessingStore;
	}

	/**
	 * Abort the current agentic flow signal without clearing loading state.
	 * Used by "Send immediately" to force the agentic loop to exit so that
	 * the pending steering message can be re-sent.
	 *
	 * Any tool calls captured mid-stream are dropped before the abort so the
	 * pending message (or a manual follow-up) does not re-send a half-received
	 * tool call with invalid JSON arguments to the server. Mirrors what the
	 * Stop button already does through stopGenerationForChat.
	 */
	async abortCurrentFlow(convId: string): Promise<void> {
		await this.savePartialResponseIfNeeded(convId);
		const c = this.abortControllers.get(convId);

		if (c) {
			c.abort();
			this.abortControllers.delete(convId);
		}
	}
	async addMessage(
		role: MessageRole,
		content: string,
		type: MessageType = MessageType.TEXT,
		parent: string = '-1',
		extras?: DatabaseMessageExtra[],
		isSynthetic?: boolean,
		pin?: PinNote
	): Promise<DatabaseMessage> {
		const activeConv = conversationsStore.activeConversation;

		if (!activeConv) throw new Error('No active conversation');

		let parentId: string | null;

		if (parent === '-1') {
			const am = conversationsStore.activeMessages;

			if (am.length > 0) parentId = am[am.length - 1].id;
			else {
				const all = await conversationsStore.getConversationMessages(activeConv.id);
				const r = all.find((m) => m.parent === null && m.type === 'root');

				parentId = r ? r.id : await DatabaseService.createRootMessage(activeConv.id);
			}
		} else parentId = parent;

		const message = await DatabaseService.createMessageBranch(
			{
				children: [],
				content,
				convId: activeConv.id,
				extra: extras,
				isSynthetic,
				...(pin ?? {}),
				role,
				timestamp: Date.now(),
				toolCalls: '',
				type
			},
			parentId
		);

		conversationsStore.addMessageToActive(message);
		await conversationsStore.updateCurrentNode(message.id);
		conversationsStore.updateConversationTimestamp();

		return message;
	}
	/** Adds the chat's system message (or finds it) and returns its id. `edit: false`: the message does not open for editing (a caller that writes its words itself). */
	async addSystemPrompt(
		draft?: { message: string; files: ChatUploadedFile[] },
		{ edit = true }: { edit?: boolean } = {}
	): Promise<string | null> {
		let activeConv = conversationsStore.activeConversation;

		if (!activeConv) {
			await conversationsStore.createConversation(undefined, draft);
			activeConv = conversationsStore.activeConversation;
		}

		if (!activeConv) return null;

		try {
			const allMessages = await conversationsStore.getConversationMessages(activeConv.id);
			const rootMessage = allMessages.find((m) => m.type === 'root' && m.parent === null);
			const rootId = rootMessage
				? rootMessage.id
				: await DatabaseService.createRootMessage(activeConv.id);
			const existingSystemMessage = allMessages.find(
				(m) => m.role === MessageRole.SYSTEM && m.parent === rootId
			);

			if (existingSystemMessage) {
				if (edit) this.pendingEditMessageId = existingSystemMessage.id;

				if (!conversationsStore.activeMessages.some((m) => m.id === existingSystemMessage.id)) {
					conversationsStore.paging.supersede(); // a branch switch still loading must not put its answer back over this
					conversationsStore.activeMessages.unshift(existingSystemMessage);
				}

				return existingSystemMessage.id;
			}

			// the first message of the branch, wherever it is: the window may not hold it (a long chat is drawn a page at a time)
			const branch = await conversationsStore.activePath();
			const firstActiveMessage = branch.find((m) => m.parent === rootId);
			const systemMessage = await DatabaseService.createSystemMessage(
				activeConv.id,
				SYSTEM_MESSAGE_PLACEHOLDER,
				rootId
			);

			if (firstActiveMessage) {
				await DatabaseService.updateMessage(firstActiveMessage.id, {
					parent: systemMessage.id
				});
				await DatabaseService.updateMessage(systemMessage.id, {
					children: [firstActiveMessage.id]
				});
				const updatedRootChildren = rootMessage
					? rootMessage.children.filter((id: string) => id !== firstActiveMessage.id)
					: [];

				await DatabaseService.updateMessage(rootId, {
					children: [
						...updatedRootChildren.filter((id: string) => id !== systemMessage.id),
						systemMessage.id
					]
				});
				const firstMsgIndex = conversationsStore.findMessageIndex(firstActiveMessage.id);

				if (firstMsgIndex !== -1)
					conversationsStore.updateMessageAtIndex(firstMsgIndex, {
						parent: systemMessage.id
					});
			}

			conversationsStore.paging.supersede();
			conversationsStore.activeMessages.unshift(systemMessage);

			if (edit) this.pendingEditMessageId = systemMessage.id;

			conversationsStore.updateConversationTimestamp();

			return systemMessage.id;
		} catch (error) {
			console.error('Failed to add system prompt:', error);

			return null;
		}
	}
	cancelPreEncode(): void {
		if (this.preEncodeAbortController) {
			this.preEncodeAbortController.abort();
			this.preEncodeAbortController = null;
		}
	}

	/**
	 * Whether the branch holds a step to summarize before the steps a
	 * compaction preserves.
	 */
	canCompact(messages: DatabaseMessage[]): boolean {
		return canCompactMessages(messages, this.compactionPreserve(sliceAtLastCompaction(messages)));
	}

	/**
	 * Resets the loading, streaming and processing state for a conversation
	 * after a generation ends or errors. Shared by the flows' exit paths.
	 */
	cleanupStreaming(convId: string): void {
		this.setChatLoading(convId, false);
		this.clearChatStreaming(convId);
		this.processing.setState(convId, null);
	}
	clearChatStreaming(convId: string, messageId?: string): void {
		// session aware: a stale generation must not wipe a newer one's streaming state on the
		// same conversation, that would drop the frozen stop identity and stop the wrong session
		if (messageId !== undefined) {
			const cur = this.chatStreamingStates.get(convId);

			if (cur && cur.messageId !== messageId) return;
		}

		this.chatStreamingStates.delete(convId);
	}
	clearEditMode(): void {
		this.isEditModeActive = false;
		this.addFilesHandler = null;
	}

	clearPendingEditMessageId(): void {
		this.pendingEditMessageId = null;
	}

	clearPendingMessage(convId: string): void {
		this.pendingMessages.delete(convId);
	}

	/**
	 * Compacts the active branch: the model summarizes every turn since the
	 * last compaction boundary and the summary is stored in a new compaction
	 * node appended to the branch. Later requests slice the branch at that
	 * node, so the full history stays visible and navigable while the model
	 * context restarts from the summary.
	 */
	async compactConversation(): Promise<void> {
		const activeConv = conversationsStore.activeConversation;

		if (!activeConv) return;

		const convId = activeConv.id;

		if (this.isChatLoadingInternal(convId) || agenticStore.isRunning(convId)) return;

		// Snapshot of the reactive branch: the compaction node created below
		// must not leak into the summarization request.
		let source = sliceAtLastCompaction(await conversationsStore.activePath());

		// A message that never got an answer (the request was too big and failed) is taken out
		// of the way first and sent again after the compaction, so it is answered from the
		// summary. Nothing is lost: it is sent again from its own text and attachments.
		const unanswered = this.unansweredUserMessage(source);
		const withoutIt = unanswered ? source.slice(0, source.indexOf(unanswered)) : source;

		if (compactionCut(withoutIt, this.compactionPreserve(withoutIt)) === null) return;

		let resend: { content: string; extras?: DatabaseMessageExtra[] } | null = null;

		if (unanswered) {
			resend = { content: unanswered.content, extras: unanswered.extra };
			await this.deleteMessage(unanswered.id);
			source = sliceAtLastCompaction(await conversationsStore.activePath());
		}

		const preserve = this.compactionPreserve(source);
		const cut = compactionCut(source, preserve);

		if (cut === null) {
			if (resend) await this.sendMessage(resend.content, resend.extras);

			return;
		}

		this.showErrorDialog(null);
		this.setChatLoading(convId, true);

		const node = await this.addMessage(
			MessageRole.USER,
			'',
			MessageType.COMPACTION,
			'-1',
			undefined,
			true
		);

		// An interrupted compaction leaves no summary behind, so the node goes
		// along with the request instead of lingering empty in the branch.
		await this.summarizeIntoNode(convId, node, source, async () => {
			const idx = conversationsStore.findMessageIndex(node.id);

			if (idx >= 0) conversationsStore.removeMessageAtIndex(idx);

			await DatabaseService.deleteMessage(node.id);

			if (node.parent) await conversationsStore.updateCurrentNode(node.parent);
		});

		if (resend) await this.sendMessage(resend.content, resend.extras);

		const pending = this.consumePendingMessage(convId);

		if (pending) await this.sendQueuedMessage(convId, pending);
	}

	/** The steps a compaction keeps as written, as the settings set them (the Context tab asks the same question to name what the next one would fold). */
	compactionPreserve(view: DatabaseMessage[]): number {
		return preserveWithinBudget(
			view,
			Number(settingsStore.config.compactionPreservedSteps),
			Number(settingsStore.config.compactionPreservedTokens ?? COMPACTION.DEFAULT_PRESERVED_TOKENS)
		);
	}

	consumePendingMessage(
		convId: string
	): { content: string; extras?: DatabaseMessageExtra[] } | null {
		const msg = this.pendingMessages.get(convId);

		if (!msg) return null;

		this.pendingMessages.delete(convId);

		return msg;
	}

	async continueAssistantMessage(messageId: string): Promise<void> {
		return this.flows.continueAssistantMessage(messageId);
	}

	async createAssistantMessage(parentId?: string): Promise<DatabaseMessage> {
		const activeConv = conversationsStore.activeConversation;

		if (!activeConv) throw new Error('No active conversation');

		return await DatabaseService.createMessageBranch(
			{
				children: [],
				content: '',
				convId: activeConv.id,
				model: null,
				role: MessageRole.ASSISTANT,
				timestamp: Date.now(),
				toolCalls: '',
				type: MessageType.TEXT
			},
			parentId || null
		);
	}

	async deleteMessage(messageId: string): Promise<void> {
		return this.flows.deleteMessage(messageId);
	}

	/**
	 * Server-side stream sessions (discovery, attach/replay, resume retry,
	 * remote-running snapshot) live in ChatStreamManager.
	 */
	async discoverActiveStream(convId: string): Promise<void> {
		return this.streams.discoverActiveStream(convId);
	}

	dismissErrorDialog(): void {
		this.errorDialogState = null;
	}

	async editAssistantMessage(
		messageId: string,
		newContent: string,
		shouldBranch: boolean
	): Promise<void> {
		return this.flows.editAssistantMessage(messageId, newContent, shouldBranch);
	}

	async editMessageWithBranching(
		messageId: string,
		newContent: string,
		newExtras?: DatabaseMessageExtra[]
	): Promise<void> {
		return this.flows.editMessageWithBranching(messageId, newContent, newExtras);
	}

	async editUserMessagePreserveResponses(
		messageId: string,
		newContent: string,
		newExtras?: DatabaseMessageExtra[]
	): Promise<void> {
		return this.flows.editUserMessagePreserveResponses(messageId, newContent, newExtras);
	}

	/**
	 * Send the message left queued for `convId` once that conversation is
	 * active and idle (e.g. after navigating back to it).
	 */
	async flushPendingMessage(convId: string): Promise<void> {
		if (conversationsStore.activeConversation?.id !== convId) return;

		if (this.isChatLoadingInternal(convId) || agenticStore.isRunning(convId)) return;

		const pending = this.consumePendingMessage(convId);

		if (pending) await this.sendMessage(pending.content, pending.extras);
	}

	getAddFilesHandler(): ((files: File[]) => void) | null {
		return this.addFilesHandler;
	}

	/** Convs with any activity (local pipe or remote session), sidebar spinners. */
	getAllLoadingChats(): string[] {
		return this.activity.loadingConvs;
	}

	getApiOptions(): Record<string, unknown> {
		const currentConfig = settingsStore.config;
		const apiOptions: Record<string, unknown> = { stream: true, timings_per_token: true };

		if (serverStore.isRouterMode) {
			const modelName = modelsStore.selectedModelName;

			if (modelName) apiOptions.model = modelName;
		}

		if (currentConfig.systemMessage) apiOptions.systemMessage = currentConfig.systemMessage;

		// the sampling and thinking fields come from the saved settings in the agent core (the CLI reads them the same way)
		const modelId = modelsStore.selectedModelName ?? '';

		Object.assign(
			apiOptions,
			apiOptionsFromSettings(currentConfig, {
				effort: modelsStore.props.resolveReasoningEffort(
					modelId,
					conversationsStore.preferences.getReasoningEffort()
				),
				templateLevels: modelsStore.props.getReasoningEfforts(modelId)
			})
		);

		return apiOptions;
	}

	getChatStreaming(convId: string): { response: string; messageId: string } | undefined {
		return this.getChatStreamingState(convId);
	}

	/** Node id of the summary running for the conv, or null when none runs. */
	getCompactingNodeId(convId: string): string | null {
		return this.activity.getCompactingNodeId(convId);
	}

	async getDeletionInfo(messageId: string): Promise<{
		totalCount: number;
		userMessages: number;
		assistantMessages: number;
		messageTypes: string[];
	}> {
		return this.flows.getDeletionInfo(messageId);
	}

	getOrCreateAbortController(convId: string): AbortController {
		let c = this.abortControllers.get(convId);

		if (!c || c.signal.aborted) {
			c = new AbortController();
			this.abortControllers.set(convId, c);
		}

		return c;
	}

	getPendingMessageContent(convId: string): string | null {
		return this.pendingMessages.get(convId)?.content ?? null;
	}

	getPendingMessageExtras(convId: string): DatabaseMessageExtra[] | undefined {
		return this.pendingMessages.get(convId)?.extras;
	}

	getResumeModel(convId: string): string | null {
		return this.streams.getResumeModel(convId);
	}

	hasPendingMessage(convId: string): boolean {
		return this.pendingMessages.has(convId);
	}

	injectPendingMessage(convId: string, content: string, extras?: DatabaseMessageExtra[]): void {
		this.pendingMessages.set(convId, { content, extras });
	}

	isChatLoading(convId: string): boolean {
		return this.activity.isLocal(convId);
	}

	isChatLoadingInternal(convId: string): boolean {
		return this.activity.isLocal(convId) || this.chatStreamingStates.has(convId);
	}

	/**
	 * True while the conv's in-flight run is a compaction summary, which reports
	 * its own progress on the compaction row.
	 */
	isCompacting(convId: string): boolean {
		return this.activity.isCompacting(convId);
	}

	isEditing(): boolean {
		return this.isEditModeActive;
	}

	/** True while the active conversation has a live streaming pipe. */
	isStreaming(): boolean {
		return this.chatStreamingStates.has(conversationsStore.activeConversation?.id ?? '');
	}

	/** /pin <fact>: keep a fact word for word. The chat store holds it; the model reads it with the next message and in the summary-proof block. */
	async pinFact(text: string): Promise<void> {
		const conv = conversationsStore.activeConversation;

		try {
			const have = conv ? (await readPins(conv.id)).pins.map((p) => p.text) : pendingFacts();
			const result = addFact(have, text);

			if (!result.ok) return void toast.warning(result.reason);

			const fact = result.facts[result.facts.length - 1];

			if (!conv) {
				setPendingFacts(result.facts); // a new chat with no message yet: given to it when it is made

				return void toast.success(
					`Pinned (${pinsUsage(result.facts)}). It goes into every request and survives compaction.`
				);
			}

			const view = await addPin(conv.id, fact);

			logEvent('pin.changed', conv.id, { count: view.pins.length });
			toast.success(
				`Pinned (${pinsUsage(view.pins.map((p) => p.text))}). It goes to the model with your next message and survives compaction.`
			);
		} catch (error) {
			toast.warning(describeError(error));
		}
	}

	/**
	 * Record a working-directory change into chat history as a synthetic
	 * user message, so the model sees it on its next turn (the client
	 * sends the cwd itself via the x-tool-cwd header on tool calls).
	 * A plain user message is used because some chat templates reject
	 * tool messages without a preceding tool call.
	 */
	async recordCwdChange(cwd: string | null): Promise<void> {
		const content = cwd
			? formatCwdMessage(cwd, await toolsStore.resolveServerHome())
			: CWD_CLEARED_TEXT;
		// Reuse the trailing cwd row when it is already the last message, so
		// repeated picks update it in place instead of stacking another row.
		const last = conversationsStore.activeMessages[conversationsStore.activeMessages.length - 1];

		if (last && last.role === MessageRole.USER && last.isSynthetic === true) {
			await DatabaseService.updateMessage(last.id, { content, isSynthetic: true });
			conversationsStore.updateMessageAtIndex(conversationsStore.activeMessages.length - 1, {
				content,
				isSynthetic: true
			});

			return;
		}

		await this.addMessage(MessageRole.USER, content, MessageType.TEXT, '-1', undefined, true);
	}

	/**
	 * Re-runs the summary of an existing compaction node in place. The node
	 * keeps its position in the branch, so the turns below it stay untouched
	 * while the summarized context is rewritten.
	 */
	async regenerateCompaction(messageId: string): Promise<void> {
		const activeConv = conversationsStore.activeConversation;

		if (!activeConv) return;

		const convId = activeConv.id;

		if (this.isChatLoadingInternal(convId) || agenticStore.isRunning(convId)) return;

		const allMessages = await conversationsStore.getConversationMessages(convId);
		const node = findMessageById(allMessages, messageId);

		if (!node || node.type !== MessageType.COMPACTION) return;

		// The summary covers the branch above the node: walking the path up to
		// its parent keeps the old summary from being folded into the new one.
		const branchPath = node.parent ? [...filterByLeafNodeId(allMessages, node.parent, false)] : [];
		const source = sliceAtLastCompaction(branchPath);

		if (!this.canCompact(source)) return;

		this.showErrorDialog(null);
		this.setChatLoading(convId, true);

		const previous = { content: node.content, model: node.model };

		await this.summarizeIntoNode(convId, node, source, async () => {
			const idx = conversationsStore.findMessageIndex(node.id);

			if (idx >= 0) conversationsStore.updateMessageAtIndex(idx, previous);

			await DatabaseService.updateMessage(node.id, previous);
		});
	}

	async regenerateMessageWithBranching(messageId: string, modelOverride?: string): Promise<void> {
		return this.flows.regenerateMessageWithBranching(messageId, modelOverride);
	}

	/** Removes the system message from the new chat, or from the active conversation. */
	async removeSystemPrompt(): Promise<void> {
		if (!conversationsStore.activeConversation) {
			this.pendingSystemMessage = null;

			return;
		}

		// in the window, or held apart when it sits above it (a long chat is drawn a page at a time)
		const systemMessage = conversationsStore.systemMessage;

		if (systemMessage) await this.removeSystemPromptPlaceholder(systemMessage.id);
	}

	async removeSystemPromptPlaceholder(messageId: string): Promise<boolean> {
		const activeConv = conversationsStore.activeConversation;

		if (!activeConv) return false;

		try {
			const allMessages = await conversationsStore.getConversationMessages(activeConv.id);
			const systemMessage = findMessageById(allMessages, messageId);

			if (!systemMessage || systemMessage.role !== MessageRole.SYSTEM) return false;

			const rootMessage = allMessages.find((m) => m.type === 'root' && m.parent === null);

			if (!rootMessage) return false;

			if (allMessages.length === 2 && systemMessage.children.length === 0) {
				await conversationsStore.deleteConversation(activeConv.id);

				return true;
			}

			for (const childId of systemMessage.children) {
				await DatabaseService.updateMessage(childId, { parent: rootMessage.id });
				const childIndex = conversationsStore.findMessageIndex(childId);

				if (childIndex !== -1)
					conversationsStore.updateMessageAtIndex(childIndex, { parent: rootMessage.id });
			}
			await DatabaseService.updateMessage(rootMessage.id, {
				children: [
					...rootMessage.children.filter((id: string) => id !== messageId),
					...systemMessage.children
				]
			});
			await DatabaseService.deleteMessage(messageId);
			conversationsStore.forgetAbove(messageId);
			const systemIndex = conversationsStore.findMessageIndex(messageId);

			if (systemIndex !== -1) {
				conversationsStore.paging.supersede(); // a load still on its way must not put the removed prompt back
				conversationsStore.activeMessages.splice(systemIndex, 1);
			}

			if (conversationsStore.paging.system?.id === messageId)
				conversationsStore.paging.system = null;

			conversationsStore.updateConversationTimestamp();

			return false;
		} catch (error) {
			console.error('Failed to remove system prompt placeholder:', error);

			return false;
		}
	}

	/**
	 * Saves the system message written in the chat form or its dialog. A new chat keeps it
	 * pending until the first message is sent, so no empty conversation is created.
	 */
	async saveSystemPrompt(content: string): Promise<void> {
		if (!conversationsStore.activeConversation) {
			this.pendingSystemMessage = content;

			return;
		}

		await this.addSystemPrompt();

		const id = this.pendingEditMessageId;

		this.pendingEditMessageId = null;

		if (!id) return;

		await DatabaseService.updateMessage(id, { content });

		const index = conversationsStore.findMessageIndex(id);

		if (index !== -1) conversationsStore.updateMessageAtIndex(index, { content });
	}

	async sendMessage(content: string, extras?: DatabaseMessageExtra[]): Promise<void> {
		if (!content.trim() && (!extras || extras.length === 0)) return;

		const activeConv = conversationsStore.activeConversation;

		// writing in a filed-away chat brings it back to the sidebar, with or without its tab
		if (activeConv?.archived)
			await conversationsStore.setConversationArchived(activeConv.id, false);

		// If agentic loop is running, inject as a steering message instead of starting a new flow
		if (activeConv && agenticStore.isRunning(activeConv.id)) {
			agenticStore.injectSteeringMessage(activeConv.id, content, extras);

			return;
		}

		// If non-agentic streaming is active, queue as a pending message to send after completion
		if (activeConv && this.isChatLoadingInternal(activeConv.id)) {
			this.injectPendingMessage(activeConv.id, content, extras);

			return;
		}

		// Cancel any in-flight pre-encode request
		this.cancelPreEncode();

		// Nearly full: compact first, so this message starts from a summary instead of failing with
		// "request exceeds the available context size".
		const checked: { path?: DatabaseMessage[] } = {};

		if (activeConv && (await this.shouldAutoCompact(content, extras, checked))) {
			logEvent('compaction.auto', activeConv.id, {
				estimatedTokens: await this.estimateBranchTokens(0, checked.path),
				window: serverStore.contextSize
			});
			checked.path = undefined; // the chat changes below: read it again after
			await this.compactConversation();
		}

		// Consume MCP resource attachments - converts them to extras and clears the live store
		const resourceExtras = mcpStore.consumeResourceAttachmentsAsExtras();
		const allExtras = resourceExtras.length > 0 ? [...(extras || []), ...resourceExtras] : extras;

		let isNewConversation = false;

		if (!activeConv) {
			await conversationsStore.createConversation();
			isNewConversation = true;
		}

		const currentConv = conversationsStore.activeConversation;

		if (!currentConv) return;

		this.showErrorDialog(null);
		this.setChatLoading(currentConv.id, true);
		this.clearChatStreaming(currentConv.id);
		try {
			let parentIdForUserMessage: string | undefined;

			if (isNewConversation) {
				const rootId = await DatabaseService.createRootMessage(currentConv.id);
				const currentConfig = settingsStore.config;
				const systemPrompt = (
					this.pendingSystemMessage ?? currentConfig.systemMessage?.toString()
				)?.trim();

				this.pendingSystemMessage = null;

				let sysOrRootId = rootId;

				if (systemPrompt) {
					const systemMessage = await DatabaseService.createSystemMessage(
						currentConv.id,
						systemPrompt,
						rootId
					);

					conversationsStore.addMessageToActive(systemMessage);
					sysOrRootId = systemMessage.id;
				}

				// Reflect a working directory picked on the new-chat screen into
				// chat history before the first user message, so the model sees
				// it on its first turn. createConversation() has already threaded
				// the pending pick onto the conversation.
				if (currentConv.cwd) {
					const cwdMessage = await this.addMessage(
						MessageRole.USER,
						formatCwdMessage(currentConv.cwd, await toolsStore.resolveServerHome()),
						MessageType.TEXT,
						sysOrRootId,
						undefined,
						true
					);

					parentIdForUserMessage = cwdMessage.id;
				} else {
					parentIdForUserMessage = sysOrRootId;
				}
			}

			// Pins that changed since the held pins block ride on this message, so the system message (and the server's cache) stays as it is.
			// The whole branch is read ONCE here (a long chat is paged, so each read is a request): the pin delta uses it, and so does the model request below.
			const branchBefore =
				!isNewConversation && checked.path ? checked.path : await conversationsStore.activePath();
			const pin = await takePinDelta(currentConv.id, branchBefore).catch(() => null);
			const userMessage = await this.addMessage(
				MessageRole.USER,
				content,
				MessageType.TEXT,
				parentIdForUserMessage ?? '-1',
				allExtras,
				undefined,
				pin ?? undefined
			);

			if (isNewConversation && content)
				await conversationsStore.applyTitleFromContent(currentConv.id, content);

			const assistantMessage = await this.createAssistantMessage(userMessage.id);

			conversationsStore.addMessageToActive(assistantMessage);
			await this.streamChatCompletion(
				[...branchBefore, userMessage],
				assistantMessage,
				undefined,
				undefined,
				undefined,
				settingsStore.config.titleGenerationUseLLM && isNewConversation ? content : undefined
			);
		} catch (error) {
			if (isAbortError(error)) {
				this.setChatLoading(currentConv.id, false);

				return;
			}

			console.error('Failed to send message:', error);
			this.setChatLoading(currentConv.id, false);

			// "Request exceeds the available context size": compact, then send it again, once.
			const overflow = (
				error as Error & { contextInfo?: { n_prompt_tokens: number; n_ctx: number } }
			).contextInfo;

			// The server says how big the request really was: learn how far off our estimate was.
			if (overflow) observeRealTokens(overflow.n_prompt_tokens, await this.estimateBranchTokens());

			const dialogType =
				error instanceof Error && error.name === 'TimeoutError'
					? ErrorDialogType.TIMEOUT
					: ErrorDialogType.SERVER;
			const contextInfo = (
				error as Error & { contextInfo?: { n_prompt_tokens: number; n_ctx: number } }
			).contextInfo;

			this.showErrorDialog({
				contextInfo,
				message: error instanceof Error ? error.message : 'Unknown error',
				type: dialogType
			});
		}
	}

	setChatLoading(convId: string, loading: boolean): void {
		if (loading) {
			this.activity.markLocal(convId);
		} else {
			this.activity.localEnded(convId);
			this.setChatReasoning(convId, false);
		}
	}

	setChatReasoning(convId: string, reasoning: boolean): void {
		if (reasoning) this.chatReasoningStates.set(convId, true);
		else this.chatReasoningStates.delete(convId);
	}

	setChatStreaming(
		convId: string,
		response: string,
		messageId: string,
		model?: string | null
	): void {
		this.chatStreamingStates.set(convId, {
			messageId,
			model: model ?? this.chatStreamingStates.get(convId)?.model,
			response
		});
	}

	setEditModeActive(handler: (files: File[]) => void): void {
		this.isEditModeActive = true;
		this.addFilesHandler = handler;
	}

	showErrorDialog(state: ErrorDialogState | null): void {
		// a model that is alive but cannot answer: tell the store at once, so Systems and Home say so too (model_health.py)
		if (state && !state.contextInfo && isModelFailure(state.message))
			reportModelFailure(state.message);

		this.errorDialogState = state;
	}
	/** /pins: opens this chat's Memory page (the Pins section is slice P5; until it lands the list is also shown here, so nothing is lost). */
	async showPinnedFacts(): Promise<void> {
		const conv = conversationsStore.activeConversation;

		try {
			const texts = conv ? (await readPins(conv.id)).pins.map((p) => p.text) : pendingFacts();

			if (conv) void goto(memoryLinks.chat(conv.id));

			toast.info(listFacts(texts), { duration: 12000 });
		} catch (error) {
			toast.warning(describeError(error));
		}
	}

	async stopGeneration(): Promise<void> {
		const activeConv = conversationsStore.activeConversation;

		if (!activeConv) return;

		await this.stopGenerationForChat(activeConv.id);
	}

	async stopGenerationForChat(convId: string): Promise<void> {
		await this.savePartialResponseIfNeeded(convId);
		// tell the server to stop the generation, not just drop the HTTP socket. without this the
		// detached drain keeps producing tokens until eos or max_tokens. use the frozen identity
		// captured when the session started, not the live dropdown
		const streamStateForStop = this.chatStreamingStates.get(convId);
		const modelForStop = streamStateForStop?.model ?? ChatService.getStreamState(convId)?.model;

		void ChatService.cancelServerStream(convId, modelForStop);
		// an explicit stop leaves nothing to resume and kills a pending resume retry
		ChatService.clearStreamState(convId);
		this.streams.cancelResumeRetry(convId);
		this.abortRequest(convId);
		this.setChatLoading(convId, false);
		this.clearChatStreaming(convId);
		this.processing.setState(convId, null);
		this.clearPendingMessage(convId);
		// a message queued while the run was going is not wanted any more: the next message starts a new flow
		agenticStore.clearSteeringMessage(convId);
	}

	async streamChatCompletion(
		allMessages: DatabaseMessage[],
		assistantMessage: DatabaseMessage,
		onComplete?: (content: string) => Promise<void>,
		onError?: (error: Error) => void,
		modelOverride?: string | null,
		firstUserMessageContent?: string
	): Promise<void> {
		// the ::model suffix in the stream identity is only for router mode, where it routes to the
		// owning child. in single-model mode the identity stays the bare conv id so that attach, stop
		// and reattach all agree, regardless of fresh send vs regenerate passing a resolved model
		let effectiveModel: string | null | undefined = undefined;

		if (serverStore.isRouterMode) {
			const conversationModel = getConversationModel(allMessages);

			effectiveModel = modelOverride || modelsStore.selectedModelName || conversationModel;
		}

		// a router serves the props the request options read once the model is loaded, so the
		// request waits for the load, and a stop during the wait aborts it
		const abortController = this.getOrCreateAbortController(assistantMessage.convId);

		if (serverStore.isRouterMode && effectiveModel) {
			await modelsStore.status.ensureLoaded(effectiveModel);

			if (abortController.signal.aborted) return;

			if (!modelsStore.props.getModelProps(effectiveModel))
				await modelsStore.props.fetchModelProps(effectiveModel);
		}

		await ensureLearningMemory(assistantMessage.convId);

		// Every request path funnels through here, so the compaction boundary
		// applied once covers the plain send, the agentic flow, and the
		// pre-encode that reuses this list from the closure.
		allMessages = sliceAtLastCompaction(allMessages);

		// Mutable state for the current message being streamed
		let currentMessageId = assistantMessage.id;
		let streamedContent = '';
		let streamedReasoningContent = '';
		let resolvedModel: string | null = null;
		let resolvedModelPath: string | null = null;
		let modelPersisted = false;

		const convId = assistantMessage.convId;

		// Tracks the last message created in this flow. Used as the parent for the next
		// turn's assistant message so createAssistantMessage does not have to read
		// conversationsStore.activeMessages, which may belong to a different conversation
		// after the user navigates while the loop is still running.
		let lastCreatedInFlow = currentMessageId;

		// freeze the POST identity from t0 so a stop cancels with the exact session key,
		// never a stale or empty model resolved later
		this.setChatStreaming(convId, streamedContent, currentMessageId, effectiveModel);

		const recordModel = (modelName: string | null | undefined, persistImmediately = true): void => {
			const record = nextModelRecord(modelName, {
				model: resolvedModel,
				modelPath: resolvedModelPath
			});

			if (!record) return;

			resolvedModel = record.model;
			resolvedModelPath = record.modelPath;
			const idx = conversationsStore.findMessageIndex(currentMessageId);

			conversationsStore.updateMessageAtIndex(idx, record);

			if (persistImmediately && !modelPersisted) {
				modelPersisted = true;
				DatabaseService.updateMessage(currentMessageId, record).catch(() => {
					modelPersisted = false;
					resolvedModel = null;
					resolvedModelPath = null;
				});
			}
		};

		let completionIdRecorded = false;

		const recordCompletionId = (id: string): void => {
			if (!id || completionIdRecorded) return;

			completionIdRecorded = true;
			const idx = conversationsStore.findMessageIndex(currentMessageId);

			conversationsStore.updateMessageAtIndex(idx, { completionId: id });
			DatabaseService.updateMessage(currentMessageId, { completionId: id }).catch(() => {
				completionIdRecorded = false;
			});
		};
		const updateStreamingUI = () => {
			this.setChatStreaming(convId, streamedContent, currentMessageId, effectiveModel);
			const idx = conversationsStore.findMessageIndex(currentMessageId);

			conversationsStore.updateMessageAtIndex(idx, { content: streamedContent });
		};
		const cleanupStreamingState = () => {
			this.setChatLoading(convId, false);
			this.clearChatStreaming(convId, currentMessageId);
			this.processing.setState(convId, null);
		};

		this.processing.setActiveConversation(convId);
		const streamCallbacks: ChatStreamCallbacks = {
			createAssistantMessage: async () => {
				// Reset streaming state for new message
				streamedContent = '';
				streamedReasoningContent = '';

				const msg = await DatabaseService.createMessageBranch(
					{
						children: [],
						content: '',
						convId,
						model: resolvedModel,
						modelPath: resolvedModelPath ?? undefined,
						role: MessageRole.ASSISTANT,
						timestamp: Date.now(),
						toolCalls: '',
						type: MessageType.TEXT
					},
					lastCreatedInFlow
				);

				if (conversationsStore.activeConversation?.id === convId) {
					conversationsStore.addMessageToActive(msg);
				}

				currentMessageId = msg.id;
				lastCreatedInFlow = msg.id;

				return msg;
			},
			createToolResultMessage: async (
				toolCallId: string,
				content: string,
				extras?: DatabaseMessageExtra[],
				toolCwd?: string
			) => {
				const msg = await DatabaseService.createMessageBranch(
					{
						children: [],
						content,
						convId,
						extra: extras,
						role: MessageRole.TOOL,
						timestamp: Date.now(),
						toolCallId,
						toolCalls: '',
						toolCwd,
						type: MessageType.TEXT
					},
					currentMessageId
				);

				// mirror into the active store and move the node pointer only when this
				// conversation is displayed; otherwise persist the node move straight to
				// the db for the owning conv so a foreign conv's currNode stays untouched
				if (conversationsStore.activeConversation?.id === convId) {
					conversationsStore.addMessageToActive(msg);
					await conversationsStore.updateCurrentNode(msg.id);
				} else {
					await DatabaseService.updateCurrentNode(convId, msg.id);
				}

				lastCreatedInFlow = msg.id;

				return msg;
			},
			onAssistantTurnComplete: async (
				content: string,
				reasoningContent: string | undefined,
				timings: ChatMessageTimings | undefined,
				toolCalls: import('#lib/types/api.js').ApiChatCompletionToolCall[] | undefined
			) => {
				const updateData: Record<string, unknown> = {
					content,
					reasoningContent: reasoningContent || undefined,
					timings,
					toolCalls: toolCalls ? JSON.stringify(toolCalls) : ''
				};

				if (resolvedModel && !modelPersisted) {
					updateData.model = resolvedModel;
					updateData.modelPath = resolvedModelPath;
				}

				await DatabaseService.updateMessage(currentMessageId, updateData);
				const idx = conversationsStore.findMessageIndex(currentMessageId);
				const uiUpdate: Partial<DatabaseMessage> = {
					content,
					reasoningContent: reasoningContent || undefined,
					toolCalls: toolCalls ? JSON.stringify(toolCalls) : ''
				};

				if (timings) uiUpdate.timings = timings;

				if (resolvedModel) {
					uiUpdate.model = resolvedModel;
					if (resolvedModelPath) uiUpdate.modelPath = resolvedModelPath;
				}

				// touch the active ui array and node pointer only when this conversation
				// is displayed; otherwise persist the node move straight to the db so a
				// foreign conv's currNode stays untouched
				if (conversationsStore.activeConversation?.id === convId) {
					conversationsStore.updateMessageAtIndex(idx, uiUpdate);
					await conversationsStore.updateCurrentNode(currentMessageId);
				} else {
					await DatabaseService.updateCurrentNode(convId, currentMessageId);
				}
			},
			onChunk: (chunk: string) => {
				streamedContent += chunk;
				updateStreamingUI();
				this.setChatReasoning(convId, false);
			},
			onCompletionId: (id: string) => recordCompletionId(id),
			onError: async (error: Error) => {
				if (isAbortError(error)) {
					cleanupStreamingState();
					// If aborted with a pending message (e.g. "Send immediately"), re-send it
					const pending = this.consumePendingMessage(convId);

					if (pending) {
						void this.sendQueuedMessage(convId, pending);
					}

					return;
				}

				console.error('Streaming error:', error);
				// keep whatever was streamed so far, the message stays in memory and in DB
				await this.savePartialResponseIfNeeded(convId);
				cleanupStreamingState();
				this.clearPendingMessage(convId);

				const contextInfo = (
					error as Error & { contextInfo?: { n_prompt_tokens: number; n_ctx: number } }
				).contextInfo;

				this.showErrorDialog({
					contextInfo,
					message: error.message,
					type: error.name === 'TimeoutError' ? ErrorDialogType.TIMEOUT : ErrorDialogType.SERVER
				});

				if (onError) onError(error);
			},
			onFlowComplete: (finalTimings?: ChatMessageTimings) => {
				if (finalTimings) {
					const idx = conversationsStore.findMessageIndex(assistantMessage.id);

					conversationsStore.updateMessageAtIndex(idx, { timings: finalTimings });
					DatabaseService.updateMessage(assistantMessage.id, {
						timings: finalTimings
					}).catch(console.error);
				}

				cleanupStreamingState();

				if (onComplete) onComplete(streamedContent);

				// write the chat down in its notebook (only the new messages are added)
				if (
					settingsStore.config.notebookTools !== false &&
					conversationsStore.activeConversation?.id === convId
				) {
					void syncNotebook(convId, conversationsStore.activeMessages);
				}

				// pin as we go: the store's code rules read this turn (a stated fact or rule, a corrected value, an error code, a saved file) and the line under the reply says what they pinned
				void pinAsWeGo(convId);

				if (serverStore.isRouterMode) modelsStore.fetchRouterModels().catch(console.error);

				// Pre-encode conversation in KV cache for faster next turn
				if (settingsStore.config.preEncodeConversation) {
					void this.triggerPreEncode(convId, lastCreatedInFlow, effectiveModel);
				}
			},
			onModel: (modelName: string) => recordModel(modelName),
			onReasoningChunk: (chunk: string) => {
				streamedReasoningContent += chunk;
				// mark streaming state so a stop mid-thinking can persist the partial reasoning
				this.setChatStreaming(convId, streamedContent, currentMessageId, effectiveModel);
				const idx = conversationsStore.findMessageIndex(currentMessageId);

				conversationsStore.updateMessageAtIndex(idx, {
					reasoningContent: streamedReasoningContent
				});
				this.setChatReasoning(convId, true);
			},
			onTimings: (timings?: ChatMessageTimings, promptProgress?: ChatMessagePromptProgress) => {
				this.processing.applyStreamTimings(timings, promptProgress, convId);
			},
			onToolCallsStreaming: (toolCalls) => {
				const idx = conversationsStore.findMessageIndex(currentMessageId);

				conversationsStore.updateMessageAtIndex(idx, {
					toolCalls: JSON.stringify(toolCalls)
				});
			},
			onTurnComplete: (intermediateTimings: ChatMessageTimings) => {
				// Update the first assistant message with cumulative agentic timings
				const idx = conversationsStore.findMessageIndex(assistantMessage.id);

				conversationsStore.updateMessageAtIndex(idx, { timings: intermediateTimings });
			},
			updateToolResultMessage: async (
				messageId: string,
				content: string,
				extras?: DatabaseMessageExtra[]
			) => {
				// Persist latest content + merged extras; mirror into the active
				// store so the chat view sees live updates for streaming tools
				// (e.g. exec_shell_command). The existing tool message node
				// pointer stays put - the renderer is already scoped to it.
				const updates: Partial<DatabaseMessage> = { content };

				if (extras) {
					const idx = conversationsStore.findMessageIndex(messageId);
					const existing = idx >= 0 ? (conversationsStore.activeMessages[idx]?.extra ?? []) : [];
					const merged = [...existing, ...extras];

					updates.extra = merged;
				}

				if (conversationsStore.activeConversation?.id === convId) {
					const idx = conversationsStore.findMessageIndex(messageId);

					if (idx >= 0) conversationsStore.updateMessageAtIndex(idx, updates);
				}

				await DatabaseService.updateMessage(messageId, updates);
			}
		};
		const toolPolicy = this.toolPolicy();

		// a plain chat sends the classic request below
		if (agenticMode.enabled) {
			const agenticResult = await agenticStore.runAgenticFlow({
				callbacks: streamCallbacks,
				conversationId: convId,
				flowRootMessageId: assistantMessage.id,
				messages: allMessages,
				options: {
					...this.getApiOptions(),
					...(effectiveModel ? { model: effectiveModel } : {})
				},
				signal: abortController.signal,
				toolPolicy
			});

			if (agenticResult.handled) {
				// Generate LLM based title for new conversations after agentic flow completes
				if (firstUserMessageContent) {
					await this.generateTitleWithLLM(firstUserMessageContent, streamedContent, convId);
				}

				// Check if there's a pending steering message to re-send
				const pending = agenticStore.consumePendingSteeringMessage(convId);

				if (pending) {
					await this.sendQueuedMessage(convId, pending);
				}

				return;
			}
		}

		await ChatService.sendMessage(
			allMessages,
			{
				...this.getApiOptions(),
				waitKind: 'send',
				...(effectiveModel ? { model: effectiveModel } : {}),
				onChunk: streamCallbacks.onChunk,
				onComplete: async (
					finalContent?: string,
					reasoningContent?: string,
					timings?: ChatMessageTimings,
					toolCalls?: string
				) => {
					const content = streamedContent || finalContent || '';
					const reasoning = streamedReasoningContent || reasoningContent;
					const updateData: Record<string, unknown> = {
						content,
						reasoningContent: reasoning || undefined,
						timings,
						toolCalls: toolCalls || ''
					};

					if (resolvedModel && !modelPersisted) {
						updateData.model = resolvedModel;
						updateData.modelPath = resolvedModelPath;
					}

					await DatabaseService.updateMessage(currentMessageId, updateData);
					const idx = conversationsStore.findMessageIndex(currentMessageId);
					const uiUpdate: Partial<DatabaseMessage> = {
						content,
						reasoningContent: reasoning || undefined,
						toolCalls: toolCalls || ''
					};

					if (timings) uiUpdate.timings = timings;

					if (resolvedModel) {
						uiUpdate.model = resolvedModel;
						if (resolvedModelPath) uiUpdate.modelPath = resolvedModelPath;
					}

					conversationsStore.updateMessageAtIndex(idx, uiUpdate);
					await conversationsStore.updateCurrentNode(currentMessageId);
					cleanupStreamingState();

					// Pre-encode conversation in KV cache for faster next turn
					if (settingsStore.config.preEncodeConversation) {
						void this.triggerPreEncode(convId, currentMessageId, effectiveModel);
					}

					if (onComplete) await onComplete(content);

					if (serverStore.isRouterMode) modelsStore.fetchRouterModels().catch(console.error);

					// Generate LLM based title for new conversations (avoids stale reference
					// issue when user switches conversations while streaming)
					if (firstUserMessageContent) {
						await this.generateTitleWithLLM(firstUserMessageContent, streamedContent, convId);
					}

					// Check if there's a pending message queued during streaming
					const pending = this.consumePendingMessage(convId);

					if (pending) {
						await this.sendQueuedMessage(convId, pending);
					}
				},
				onCompletionId: streamCallbacks.onCompletionId,
				onConnectionState: (state: StreamConnectionState) => {
					if (convId === conversationsStore.activeConversation?.id) {
						this.streamConnectionState = state;
					}
				},
				onError: streamCallbacks.onError,
				onModel: streamCallbacks.onModel,
				onReasoningChunk: streamCallbacks.onReasoningChunk,
				onTimings: streamCallbacks.onTimings,
				stream: true
			},
			convId,
			abortController.signal
		);
	}

	syncLoadingStateForChat(convId: string): void {
		const s = this.chatStreamingStates.get(convId);

		this.processing.setActiveConversation(convId);

		// Sync streaming content to activeMessages so UI displays current content
		if (s?.response && s?.messageId) {
			const idx = conversationsStore.findMessageIndex(s.messageId);

			if (idx !== -1) {
				conversationsStore.updateMessageAtIndex(idx, { content: s.response });
			}
		}
	}

	async syncRemoteRunningStreams(): Promise<void> {
		return this.streams.syncRemoteRunningStreams();
	}

	/**
	 * /move <folder> [all] and /copy <folder> [all]: work in another folder from now on and bring the files this chat
	 * wrote (or every file with `all`). The folder can be a short name (`Github/my-project`): it is looked for, and if
	 * more than one place matches, they are listed and nothing happens until a full path is given.
	 */
	async transferFolder(mode: 'move' | 'copy', argument: string): Promise<void> {
		const conv = conversationsStore.activeConversation;

		if (!conv) return void toast.warning('Open a chat first: /move works on the chat you are in.');

		const { all, text } = parseTransferArgument(argument);

		if (!text)
			return void toast.warning(
				`Say where: /${mode} Github/my-project   (add "all" to bring every file)`
			);

		try {
			const found = await findFolders(text);

			if (found.length === 0) {
				return void toast.warning(
					`No folder found for "${text}". Give the full path, like ~/Documents/Github/my-project.`
				);
			}

			if (found.length > 1) {
				return void toast.warning(
					`More than one folder matches "${text}": ${found.map((f, i) => `${i + 1}) ${f}`).join('   ')}. Run /${mode} again with the full path.`,
					{ duration: 15000 }
				);
			}

			const target = found[0];
			const from = conv.cwd ?? (await chatFolderFor(conv.id));

			if (!from) return void toast.error('This chat has no working folder to take files from.');

			// a chat's own scratch folder is all its own: it always carries everything
			const own = /\/\.(?:margin|llama-ui-lab)\/chats\//.test(from);
			const files = all || own ? [] : filesWrittenBy(await conversationsStore.activePath(), from);
			const result = await transferFiles({ all: all || own, files, from, mode, to: target });

			await conversationsStore.preferences.setCwd(target);
			await this.recordCwdChange(target);
			logEvent('folder.transfer', conv.id, {
				copied: result.done.length,
				mode,
				skipped: result.skipped.length
			});
			toast.success(describeTransfer(mode, target, result.done, result.skipped), {
				duration: 12000
			});
		} catch (error) {
			reportStoreError(error, () => void this.transferFolder(mode, argument));
		}
	}

	/** /unpin <number|all> */
	async unpinFact(argument: string): Promise<void> {
		const conv = conversationsStore.activeConversation;

		try {
			if (!conv) {
				const pending = pendingFacts();
				const result = unpinTargets(
					pending.map((_, i) => ({ id: String(i) })),
					argument
				);

				if (!result.ok) return void toast.warning(result.reason);

				const left = pending.filter((_, i) => !result.ids.includes(String(i)));

				setPendingFacts(left);

				return void toast.success(
					left.length ? `Removed. ${left.length} still pinned.` : 'Nothing is pinned now.'
				);
			}

			const current = (await readPins(conv.id)).pins;
			const result = unpinTargets(current, argument);

			if (!result.ok) return void toast.warning(result.reason);

			let left = current.length;

			for (const id of result.ids) left = (await removePin(conv.id, id)).pins.length;

			logEvent('pin.changed', conv.id, { count: left });
			toast.success(left ? `Removed. ${left} still pinned.` : 'Nothing is pinned now.');
		} catch (error) {
			toast.warning(describeError(error));
		}
	}

	/**
	 * Message flows (edit / regenerate / continue / delete) live in
	 * ChatMessageFlows; these delegate so consumers keep a single entry point.
	 */
	private abortRequest(convId?: string): void {
		if (convId) {
			const c = this.abortControllers.get(convId);

			if (c) {
				c.abort();
				this.abortControllers.delete(convId);
			}
		} else {
			for (const c of this.abortControllers.values()) c.abort();
			this.abortControllers.clear();
		}
	}

	/** The notes of the compaction before `node` in this branch, as written, or null. */
	private async earlierNotes(
		node: DatabaseMessage,
		path?: DatabaseMessage[]
	): Promise<string | null> {
		const all = path ?? (await conversationsStore.activePath());
		const at = all.findIndex((m) => m.id === node.id);

		for (let i = (at >= 0 ? at : all.length) - 1; i >= 0; i--) {
			if (all[i].type === MessageType.COMPACTION && all[i].content.trim()) return all[i].content;
		}

		return null;
	}

	/** How many compactions with notes come before `node` in this branch: the episodes already saved. */
	private async episodesBefore(node: DatabaseMessage, path?: DatabaseMessage[]): Promise<number> {
		const all = path ?? (await conversationsStore.activePath());
		const at = all.findIndex((m) => m.id === node.id);

		return all
			.slice(0, at >= 0 ? at : all.length)
			.filter((m) => m.type === MessageType.COMPACTION && m.content.trim()).length;
	}

	/**
	 * Rough size of the next request: the branch since the last compaction, the notes that go in
	 * every request, and text about to be sent. Scaled by what the server has told us about how
	 * far our estimates are off (see token-scale.ts).
	 */
	private async estimateBranchTokens(extraChars = 0, path?: DatabaseMessage[]): Promise<number> {
		const view = sliceAtLastCompaction(path ?? (await conversationsStore.activePath()));
		const notes =
			learningMemoryText(conversationsStore.activeConversation?.id).length +
			learningFolderText(conversationsStore.activeConversation?.id).length;

		return (
			view.reduce((sum, m) => sum + estimateMessageTokens(m), 0) +
			Math.ceil(((notes + extraChars) / COMPACTION.CHARS_PER_TOKEN) * tokenScale())
		);
	}

	private async generateTitleWithLLM(
		userContent: string,
		assistantContent: string,
		convId: string
	): Promise<void> {
		const effectiveModel =
			serverStore.isRouterMode && modelsStore.selectedModelName
				? modelsStore.selectedModelName
				: undefined;
		const configValue = settingsStore.config;
		const titlePromptTemplate =
			typeof configValue.titleGenerationPrompt === 'string' &&
			configValue.titleGenerationPrompt.trim()
				? configValue.titleGenerationPrompt
				: TITLE_GENERATION.DEFAULT_PROMPT;
		const titlePrompt = titlePromptTemplate
			.replace('{{USER}}', String(userContent || ''))
			.replace('{{ASSISTANT}}', String(assistantContent || ''));
		const titleMessage: ApiChatMessageData = {
			content: titlePrompt,
			role: MessageRole.USER
		};
		const titleResponse = await ChatService.generateTitle(titleMessage, effectiveModel);

		if (!titleResponse) {
			return;
		}

		let cleanTitle = titleResponse.trim();

		cleanTitle = cleanTitle
			.replace(TITLE_GENERATION.PREFIX_PATTERN, '')
			.replace(TITLE_GENERATION.QUOTE_PATTERN, '')
			.trim();

		if (!cleanTitle || cleanTitle.length < TITLE_GENERATION.MIN_LENGTH) {
			// the fallback title is the user's own text, so `@`-mentions collapse there too
			const firstLine = generateConversationTitle(userContent, true);

			cleanTitle = firstLine || TITLE_GENERATION.FALLBACK;
		}

		if (cleanTitle && cleanTitle.length >= TITLE_GENERATION.MIN_LENGTH) {
			await conversationsStore.updateConversationName(convId, cleanTitle);
		}
	}

	private getChatStreamingState(
		convId: string
	): { response: string; messageId: string } | undefined {
		return this.chatStreamingStates.get(convId);
	}

	/**
	 * Pre-encodes the branch ending at the leaf as the next turn reads it: the
	 * stored path cut at its last compaction, with the tools, message shaping
	 * and reasoning handling of the chat, so the server warms the very prefix
	 * that turn extends. Its prompt timings, or null when it returned none.
	 */
	private async preEncodeBranch(
		convId: string,
		leafId: string,
		model: string | null | undefined,
		signal: AbortSignal
	): Promise<ChatMessageTimings | null> {
		const allMessages = await conversationsStore.getConversationMessages(convId);
		const branchPath = [...filterByLeafNodeId(allMessages, leafId, false)];
		const request = await agenticStore.requestFor(
			await ChatService.normalizeMessagesForApi(sliceAtLastCompaction(branchPath), model),
			this.toolPolicy(),
			convId
		);

		// the options the next turn's send carries (the model of this turn), so the warm-up renders the same prompt
		return ChatService.preEncode(
			request.messages,
			{ ...this.getApiOptions(), ...(model ? { model } : {}) },
			signal,
			request.tools
		);
	}

	private async savePartialResponseIfNeeded(convId?: string): Promise<void> {
		const conversationId = convId || conversationsStore.activeConversation?.id;

		if (!conversationId) return;

		const streamingState = this.getChatStreamingState(conversationId);

		if (!streamingState) return;

		const messages =
			conversationId === conversationsStore.activeConversation?.id
				? conversationsStore.activeMessages
				: await conversationsStore.getConversationMessages(conversationId);

		if (!messages.length) return;

		const lastMessage = messages[messages.length - 1];

		if (lastMessage?.role !== MessageRole.ASSISTANT) return;

		const partialContent = streamingState.response;
		const partialReasoning = lastMessage.reasoningContent || '';
		// snapshot the streamed tool calls before clearing so we still know whether
		// anything was captured when deciding to skip the DB write below
		const hadPartialToolCalls = !!lastMessage.toolCalls?.trim();

		// nothing to persist when content, reasoning, and streamed tool calls are all empty
		// (e.g. stop before any token). otherwise drop the partial tool call and write whatever
		// was streamed: incomplete arguments (truncated JSON, missing closing quote) would
		// otherwise be re-sent to the server on the next turn and rejected.
		if (!partialContent.trim() && !partialReasoning.trim() && !hadPartialToolCalls) return;

		try {
			const updateData: {
				content?: string;
				reasoningContent?: string;
				toolCalls?: string;
				timings?: ChatMessageTimings;
			} = {
				toolCalls: ''
			};

			if (partialContent.trim()) updateData.content = partialContent;

			if (partialReasoning.trim()) updateData.reasoningContent = partialReasoning;

			const lastKnownState = this.processing.getState(conversationId);

			if (lastKnownState) {
				updateData.timings = {
					cache_n: lastKnownState.cacheTokens || 0,
					predicted_ms:
						lastKnownState.tokensPerSecond && lastKnownState.tokensDecoded
							? (lastKnownState.tokensDecoded / lastKnownState.tokensPerSecond) * 1000
							: undefined,
					predicted_n: lastKnownState.tokensDecoded || 0,
					prompt_ms: lastKnownState.promptMs,
					prompt_n: lastKnownState.promptTokens || 0
				};
			}

			await DatabaseService.updateMessage(lastMessage.id, updateData);
			lastMessage.content = partialContent;
			// mirror the drop into the in-memory message so the next request sent via
			// sendMessage (queued pending, Send immediately, or manual follow-up) reads
			// the cleared value, not whatever the streaming widget had been showing
			lastMessage.toolCalls = '';

			if (updateData.timings) lastMessage.timings = updateData.timings;
		} catch (error) {
			lastMessage.content = partialContent;
			lastMessage.toolCalls = '';
			console.error('Failed to save partial response:', error);
		}
	}

	/**
	 * Re-send a message queued while `convId` was busy. sendMessage targets the
	 * active conversation, so if the user navigated away the message stays
	 * queued on its own conversation until flushPendingMessage picks it up.
	 */
	private async sendQueuedMessage(
		convId: string,
		msg: { content: string; extras?: DatabaseMessageExtra[] }
	): Promise<void> {
		if (conversationsStore.activeConversation?.id !== convId) {
			this.pendingMessages.set(convId, msg);

			return;
		}

		await this.sendMessage(msg.content, msg.extras);
	}

	/**
	 * Whether sending `content` now would fill the window enough that the chat should be compacted
	 * first. Uses rough sizes (the server's real count only arrives with the answer) and the
	 * window the server reports. False when the setting is off, the window is unknown, or there
	 * is nothing to cut.
	 */
	private async shouldAutoCompact(
		content: string,
		extras?: DatabaseMessageExtra[],
		read?: { path?: DatabaseMessage[] }
	): Promise<boolean> {
		const autoAt = autoCompactFraction(settingsStore.config);

		if (autoAt === null) return false;

		const contextSize = serverStore.contextSize;

		if (!contextSize) return false;

		await ensureLearningMemory(conversationsStore.activeConversation?.id);

		// canCompact trims the chat to the last summary itself: give it the whole branch, never an
		// already trimmed one (trimming twice breaks it from the second compaction on).
		const path = await conversationsStore.activePath();

		// `read` hands the branch to the caller, so a send that does not compact does not read it a second time
		if (read) read.path = path;

		if (!this.canCompact(path)) {
			return false;
		}

		const attached = (extras ?? []).reduce(
			(n, e) => n + ('content' in e && typeof e.content === 'string' ? e.content.length : 0),
			0
		);

		return (
			(await this.estimateBranchTokens(content.length + attached, path)) > contextSize * autoAt
		);
	}

	/**
	 * The size the context has after a compaction, when the real one could not be read (the model was
	 * busy, so the branch was not re-encoded): an estimate from the same rough sizes the compaction uses.
	 * Without it the gauge keeps showing the size from before the compaction, as if nothing was freed.
	 * The real number replaces it at the next turn.
	 */
	private async stampEstimatedSize(
		convId: string,
		nodeId: string,
		summaryTimings?: ChatMessageCompactionTimings
	): Promise<void> {
		if (conversationsStore.activeConversation?.id !== convId) return;

		const estimate = await this.estimateBranchTokens();
		const stamped = {
			cache_n: 0,
			predicted_n: 0,
			prompt_n: estimate,
			...(summaryTimings ? { compaction: summaryTimings } : {})
		} as ChatMessageTimings;
		const updates: Partial<DatabaseMessage> = {
			timings: stamped,
			...afterRecord(estimate, true, this.compactionBeforeApproximate.get(nodeId) ?? false)
		};

		this.compactionBeforeApproximate.delete(nodeId);
		await DatabaseService.updateMessage(nodeId, updates);

		const idx = conversationsStore.findMessageIndex(nodeId);

		if (idx >= 0) conversationsStore.updateMessageAtIndex(idx, updates);

		this.processing.setState(convId, null);
		logEvent('compaction.size_estimated', convId, { estimatedTokens: estimate });
	}

	/**
	 * The notes the next compaction starts from. Claude's merge of the saved summaries, when it is
	 * on and one exists, is cleaner than the notes grown by appending, so it is used instead, but
	 * only if it still leaves room to append.
	 */
	private async startingNotes(
		convId: string,
		node: DatabaseMessage,
		path?: DatabaseMessage[]
	): Promise<string | null> {
		const own = await this.earlierNotes(node, path);

		if (!own || settingsStore.config.compactionMergeWithClaude !== true) return own;

		const merged = await mergedEarlierNotes(convId, await this.episodesBefore(node, path));

		if (!merged || !canAppendNotes(merged)) return own;

		logEvent('compaction.merged_notes', convId, { chars: merged.length });

		return merged;
	}

	/**
	 * Streams a fresh summary of `source` into the compaction node and re-stamps
	 * the reduced context afterwards. `rollback` restores the row when nothing
	 * usable came back, so an empty or aborted summary never replaces what the
	 * node already held.
	 */
	private async summarizeIntoNode(
		convId: string,
		node: DatabaseMessage,
		source: DatabaseMessage[],
		rollback: () => Promise<void>
	): Promise<void> {
		const abortController = this.getOrCreateAbortController(convId);
		const compactionStreamId = COMPACTION.STREAM_ID_PREFIX + convId;
		// Model resolution mirrors the request funnel: the selected model
		// first, then the model the branch was generated with, so router
		// mode targets the child that owns this conversation's KV cache.
		const effectiveModel = serverStore.isRouterMode
			? modelsStore.selectedModelName || getConversationModel(source)
			: undefined;

		let summary = '';
		// a summary the output limit cut is no summary
		let truncated = false;
		let summaryModel = node.model;
		let summaryModelPath = node.modelPath;
		let summaryTimings: ChatMessageCompactionTimings | undefined;

		const writeNode = (updates: Partial<DatabaseMessage>) => {
			if (conversationsStore.activeConversation?.id !== convId) return;

			const idx = conversationsStore.findMessageIndex(node.id);

			if (idx >= 0) conversationsStore.updateMessageAtIndex(idx, updates);
		};

		// The node is the row that reports this run's progress, so the turns it
		// summarizes stay quiet for as long as it runs.
		this.activity.markCompacting(convId, node.id);
		// Clearing the stored summary first hands the row over to the pending
		// state, where it reports the prompt progress instead of the stale text.
		writeNode({ content: '' });

		// The steps the compaction keeps are part of the source the caller
		// handed over; the summarization itself reads only what lies before
		// them, so the summary describes the steps the model will still see.
		const preserve = this.compactionPreserve(source);
		const cut = compactionCut(source, preserve);

		if (cut === null) {
			await rollback();

			return;
		}

		// Earlier notes still have room: keep them word for word and summarize only what came
		// after them, from the original messages. Summarizing a summary is what loses details.
		// The whole branch is read ONCE for this compaction (a long chat is paged, so each read is a request); the steps below share it.
		const wholeBranch = await conversationsStore.activePath();
		const earlier = await this.startingNotes(convId, node, wholeBranch);
		const append = canAppendNotes(earlier);
		const toSummarize = append
			? source.slice(0, cut).filter((m) => m.type !== MessageType.COMPACTION)
			: source.slice(0, cut);
		const compactionStartedAt = Date.now();
		const estimatedBefore = await this.estimateBranchTokens(0, wholeBranch);

		logEvent('compaction.start', convId, {
			appendedToEarlierNotes: append,
			estimatedTokens: estimatedBefore,
			messagesSummarized: toSummarize.length
		});

		try {
			// The request is the one the chat sends, its options, tools and
			// message shaping, cut before the preserved steps: the server
			// reuses the prefix it cached and only the instruction is new.
			const request = await agenticStore.requestFor(
				await ChatService.normalizeMessagesForApi(toSummarize, effectiveModel),
				this.toolPolicy(),
				convId
			);
			// The summary request has to fit the window with room for the summary itself.
			// ... and the writer's own window: the small local model has a fixed one, however big the
			// chat model's window is.
			const writerLimit = await summaryInputLimit();
			const summaryLimit = Math.min(
				serverStore.contextSize ? Math.floor(serverStore.contextSize * 0.75) : Infinity,
				writerLimit
			);
			const configValue = settingsStore.config;
			const compactionPrompt =
				typeof configValue.compactionPrompt === 'string' && configValue.compactionPrompt.trim()
					? configValue.compactionPrompt
					: COMPACTION.DEFAULT_PROMPT;
			// History bigger than the summary window: summarize it in chunks first (agent-core
			// chunked-summary.ts), the summary below then merges the chunk summaries. A history that
			// fits is passed on as it is. A failing chunk fails the whole compaction (the catch below).
			const reducedMessages = Number.isFinite(summaryLimit)
				? await reduceForSummary(
						request.messages,
						summaryLimit,
						compactionPrompt,
						async (chunk): Promise<string> => {
							if (configValue.compactionUseSummaryModel !== false) {
								try {
									return (
										await summarizeViaStore(chunk, compactionPrompt, abortController.signal)
									).summary;
								} catch (error) {
									if (isAbortError(error)) throw error;

									if (error instanceof SummaryError && !error.fallback) throw error;
								}
							}

							let text = '';
							let cut = false;

							await ChatService.sendMessage(
								[...chunk, { content: compactionPrompt, role: MessageRole.USER }],
								{
									...this.getApiOptions(),
									model: effectiveModel,
									onChunk: (piece: string) => {
										text += piece;
									},
									onComplete: (
										_content: string,
										_reasoning?: string,
										_timings?: ChatMessageTimings,
										_toolCalls?: string,
										finishReason?: string
									) => {
										cut = finishReason === COMPACTION.FINISH_CUT;
									},
									requestReady: true,
									stream: true,
									tools: request.tools,
									waitKind: 'compaction'
								},
								undefined,
								abortController.signal
							);

							if (cut) throw new Error('The output limit cut the compaction summary');

							return text;
						}
					)
				: request.messages;
			const summaryMessages = Number.isFinite(summaryLimit)
				? fitForSummary(reducedMessages, summaryLimit)
				: reducedMessages;

			// A small model writes the summary when the store has one: the chat model thinks first and
			// can spend the whole limit on thinking. Any failure falls back to the chat model.
			let viaSummaryModel = false;

			if (configValue.compactionUseSummaryModel !== false) {
				try {
					const result = await summarizeViaStore(
						summaryMessages,
						compactionPrompt,
						abortController.signal
					);

					summary = result.summary;
					const record = modelRecord(result.model);

					summaryModel = record?.model ?? result.model;
					summaryModelPath = record?.modelPath ?? summaryModelPath;
					writeNode({ content: summary, ...(record ?? { model: result.model }) });
					viaSummaryModel = true;
				} catch (error) {
					if (isAbortError(error)) throw error;

					// A summary model is set up but failed: say so. Switching to the chat model here
					// would block the user's chat for minutes.
					if (error instanceof SummaryError && !error.fallback) throw error;

					console.warn('Summary model unavailable, using the chat model:', error);
				}
			}

			if (!viaSummaryModel)
				await ChatService.sendMessage(
					[...summaryMessages, { content: compactionPrompt, role: MessageRole.USER }],
					{
						...this.getApiOptions(),
						model: effectiveModel,
						onChunk: (chunk: string) => {
							summary += chunk;
							writeNode({ content: summary });
						},
						onComplete: (
							_content: string,
							_reasoning?: string,
							_timings?: ChatMessageTimings,
							_toolCalls?: string,
							finishReason?: string
						) => {
							truncated = finishReason === COMPACTION.FINISH_CUT;
						},
						onModel: (modelName: string) => {
							const record = modelRecord(modelName);

							summaryModel = record?.model ?? modelName;
							summaryModelPath = record?.modelPath ?? summaryModelPath;
							writeNode(record ?? { model: modelName });
						},
						// The summary streams through the same pipe as a chat turn, which
						// enables prompt progress on the wire; feeding it to the shared
						// processing state lets the pending row show the percentage. The
						// closing event carries the timings the row reports once done.
						onTimings: (
							timings?: ChatMessageTimings,
							promptProgress?: ChatMessagePromptProgress
						) => {
							if (timings) summaryTimings = timings;

							this.processing.applyStreamTimings(timings, promptProgress, convId);
						},
						// the frame is built above (`requestFor`, notes in): the send builds nothing again
						requestReady: true,
						stream: true,
						timings_per_token: true,
						tools: request.tools,
						waitKind: 'compaction'
					},
					// Registered under the prefixed identity: the visibility kick
					// and byte-offset resume protect the summary through tab
					// switches, while the reload probe for the bare conversation
					// id never reattaches it as a chat turn.
					compactionStreamId,
					abortController.signal
				);

			if (truncated) throw new Error('The output limit cut the compaction summary');

			if (!summary.trim()) {
				await rollback();

				return;
			}

			// the size before is recorded here, beside `kept`; the size after, once the re-encoded summary or an estimate gives it (below)
			const sizeBefore = beforeRecord(compactionTokensBefore(wholeBranch, node), estimatedBefore);
			const stored: Partial<DatabaseMessage> = {
				content: append ? appendNotes(earlier, summary) : summary,
				kept: preserve,
				...sizeBefore
			};

			this.compactionBeforeApproximate.set(node.id, sizeBefore.contextApproximate);

			if (summaryModel) stored.model = summaryModel;
			if (summaryModelPath) stored.modelPath = summaryModelPath;

			writeNode(stored);
			await DatabaseService.updateMessage(node.id, stored);
			logEvent('compaction.ok', convId, {
				appended: append,
				ms: Date.now() - compactionStartedAt,
				summaryChars: summary.length,
				writer: summaryModel
			});

			// Keep the original text of what was just summarized as files, so an exact detail the
			// summary missed can still be found later. Not waited for: it must never block or fail.
			const episodeNumber = (await this.episodesBefore(node, wholeBranch)) + 1;

			void saveEpisode(
				convId,
				conversationsStore.activeConversation?.name ?? '',
				episodeNumber,
				toSummarize
					.filter(
						(m) =>
							m.type !== MessageType.COMPACTION &&
							m.type !== MessageType.ROOT &&
							m.role !== MessageRole.SYSTEM
					)
					.map((m) =>
						toEpisodeMessage(
							m,
							[
								m.content,
								...(m.extra ?? []).map((e) =>
									'content' in e && typeof e.content === 'string'
										? `[attached: ${'name' in e ? e.name : 'file'}]\n${e.content}`
										: ''
								)
							]
								.filter(Boolean)
								.join('\n\n')
						)
					),
				summary
			).then(async ({ ledger, manifest }) => {
				// The tool actions the store listed by code and the manifest of the stored notes: kept on the node, shown to the model after the summary.
				if (ledger || manifest) {
					const saved: Partial<DatabaseMessage> = {
						...(ledger ? { ledger } : {}),
						...(manifest ? { manifest } : {})
					};

					writeNode(saved);
					await DatabaseService.updateMessage(node.id, saved);
				}

				// the notes and the folder description are read again (the assistant edits them while it works): a compaction rewrites the prompt after the system message anyway.
				// The pins block is rebuilt here too; until it is, the kept steps keep their pin notes (pins.service.ts foldPinNotes).
				await refreshChatMemory(convId);

				// One episode has nothing to merge with.
				if (episodeNumber >= 2 && settingsStore.config.compactionMergeWithClaude === true) {
					const started = await requestMerge(convId);

					logEvent('compaction.merge_requested', convId, { episodeNumber, started });
				}
			});

			// Re-encoding the reduced prefix is part of the compaction
			// itself: it rebuilds the server KV cache on the summary and
			// stamps the true context size on the node for the gauge,
			// independently of the per-turn pre-fill setting.
			void this.triggerCompactionPreEncode(convId, node.id, effectiveModel, summaryTimings);
		} catch (error) {
			await rollback();

			if (isAbortError(error)) {
				// The server keeps generating a detached summary otherwise.
				void ChatService.cancelServerStream(compactionStreamId, effectiveModel);
			} else {
				console.error('Failed to compact conversation:', error);
				logEvent('compaction.failed', convId, {
					error: error instanceof Error ? error.message : String(error)
				});

				// Too big for the window: learn the real size, so trying again cuts it down enough.
				const info = (error as Error & { contextInfo?: { n_prompt_tokens: number } }).contextInfo;

				if (info)
					observeRealTokens(info.n_prompt_tokens, await this.estimateBranchTokens(0, wholeBranch));

				this.showErrorDialog({
					message: error instanceof Error ? error.message : 'Unknown error',
					type: ErrorDialogType.SERVER
				});
			}
		} finally {
			this.abortControllers.delete(convId);
			// Nothing infers for this conversation anymore: the summarization
			// progress reported above must not outlive the request, or a
			// skipped pre-encode would leave the gauge on a live state that
			// describes the pre-compaction prompt.
			this.processing.setState(convId, null);
			this.setChatLoading(convId, false);
			// Released last: ending it after the loading flag keeps the chat
			// turns from flashing their own indicator for a tick.
			this.activity.endCompacting(convId);
		}
	}

	/** The tool policy of the active conversation, the one its requests run under. */
	private toolPolicy(): AgenticToolPolicy {
		return {
			disabledToolCategories: conversationsStore.preferences.getDisabledToolCategories(),
			disabledTools: conversationsStore.preferences.getDisabledTools()
		};
	}

	/**
	 * Pre-encodes the compacted branch and stamps the returned prompt
	 * timings on the compaction node, so the context gauge reflects the
	 * reduced context as soon as the compaction finishes instead of after
	 * the next turn.
	 */
	private async triggerCompactionPreEncode(
		convId: string,
		nodeId: string,
		model?: string | null,
		summaryTimings?: ChatMessageCompactionTimings
	): Promise<void> {
		this.cancelPreEncode();
		this.preEncodeAbortController = new AbortController();

		const signal = this.preEncodeAbortController.signal;

		try {
			const allIdle = await ChatService.areAllSlotsIdle(model, signal);

			if (!allIdle || signal.aborted) {
				if (!signal.aborted) {
					console.warn('[ChatStore] Compaction pre-encode skipped: slots busy');
					await this.stampEstimatedSize(convId, nodeId, summaryTimings);
				}

				return;
			}

			const timings = await this.preEncodeBranch(convId, nodeId, model, signal);

			if (!timings || signal.aborted) {
				if (!signal.aborted) {
					console.warn('[ChatStore] Compaction pre-encode returned no timings');
					await this.stampEstimatedSize(convId, nodeId, summaryTimings);
				}

				return;
			}

			// The row reports both what the summary cost (summaryTimings) and the
			// size of the context it left behind (timings), so the second is
			// nested under the first instead of overwriting it.
			const stamped = summaryTimings ? { ...timings, compaction: summaryTimings } : timings;
			// the real size the compaction left (what the re-encoded prompt held), recorded beside the time and `kept`
			const updates: Partial<DatabaseMessage> = {
				timings: stamped,
				...afterRecord(
					(timings.prompt_n ?? 0) + (timings.cache_n ?? 0),
					false,
					this.compactionBeforeApproximate.get(nodeId) ?? false
				)
			};

			this.compactionBeforeApproximate.delete(nodeId);
			await DatabaseService.updateMessage(nodeId, updates);

			if (conversationsStore.activeConversation?.id === convId) {
				const idx = conversationsStore.findMessageIndex(nodeId);

				if (idx >= 0) conversationsStore.updateMessageAtIndex(idx, updates);
			}

			// Nothing is inferring anymore: clearing the live processing
			// state hands the gauge over to the stamped node, which any
			// later restore also picks as the context truth.
			this.processing.setState(convId, null);
		} catch (err) {
			if (!isAbortError(err)) {
				console.warn('[ChatStore] Compaction pre-encode failed:', err);
			}
		}
	}

	/**
	 * Pre-encodes the branch ending at the leaf when every slot is idle, so
	 * the next turn finds its prefix already in the server KV cache.
	 */
	private async triggerPreEncode(
		convId: string,
		leafId: string,
		model?: string | null
	): Promise<void> {
		this.cancelPreEncode();
		this.preEncodeAbortController = new AbortController();

		const signal = this.preEncodeAbortController.signal;

		try {
			const allIdle = await ChatService.areAllSlotsIdle(model, signal);

			if (!allIdle || signal.aborted) return;

			await this.preEncodeBranch(convId, leafId, model, signal);
		} catch (err) {
			if (!isAbortError(err)) {
				console.warn('[ChatStore] Pre-encode failed:', err);
			}
		}
	}

	/**
	 * The last user message of a branch when nothing answered it: it is the last message, or only
	 * an empty assistant message (a failed request) follows it. Null otherwise.
	 */
	private unansweredUserMessage(messages: DatabaseMessage[]): DatabaseMessage | null {
		const real = messages.filter(
			(m) =>
				m.type !== MessageType.COMPACTION &&
				m.type !== MessageType.ROOT &&
				m.role !== MessageRole.SYSTEM
		);

		let last = real[real.length - 1];

		if (last?.role === MessageRole.ASSISTANT && !last.content.trim() && !last.toolCalls) {
			last = real[real.length - 2];
		}

		return last?.role === MessageRole.USER && last.type === MessageType.TEXT ? last : null;
	}
}

export const chatStore = new ChatStore();
