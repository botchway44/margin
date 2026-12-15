/**
 * conversationsStore - Conversation lifecycle, persistence and navigation
 *
 * Owns conversation CRUD, message tree navigation, import/export and title
 * management, persisted through DatabaseService. Per-chat options (MCP
 * overrides, reasoning effort, cwd) live in ConversationPreferences,
 * composed as {@link ConversationsStore.preferences}.
 */
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { BranchAbove } from './branch-above.svelte.ts';
import { ChatPaging } from './chat-paging.svelte.ts';
import { NEW_CHAT_TAB_ID, ROUTES } from '#lib/constants/index.ts';
import { MessageRole } from '#lib/enums/index.ts';
import { chatFolderFor } from '#lib/services/chat-folder.ts';
import { fetchPathPage } from '#lib/services/chat-path.service.ts';
import { loadConversationPage } from '#lib/services/conversation-pages.ts';
import { ConversationTransferService } from '#lib/services/conversation-transfer.service.ts';
import { DatabaseService } from '#lib/services/database.service.ts';
import { workspaceState } from '#lib/services/folder-guard.ts';
import { ensureLearningMemory } from '#lib/services/learning-memory.ts';
import { MigrationService } from '#lib/services/migration.service.ts';
import { addPin, copyPins, forgetHeldPins } from '#lib/services/pins.service.ts';
import { RouterService } from '#lib/services/router.service.ts';
import { describeError } from '#lib/services/store-error.ts';
// direct imports between stores, not via the barrel, to avoid circular deps
import { draftMessagesStore } from '#lib/stores/chat/drafts.svelte.ts';
import {
	ConversationPreferences,
	type ConversationsPreferencesHost
} from '#lib/stores/conversations/preferences.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { tabsStore } from '#lib/stores/tabs.svelte.ts';
import { filterByLeafNodeId, findLeafNode, generateConversationTitle } from '#lib/utils/index.ts';
import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
import { goto } from '#lib/utils/navigation.ts';
import { takePendingFacts } from '#lib/utils/pinned-facts.ts';
import { withSearchChatsDisabled } from '#lib/utils/search-chats.ts';
import { browser } from '$app/env';
import { resolve } from '$app/paths';
import { SvelteSet } from 'svelte/reactivity';
import { toast } from 'svelte-sonner';

class ConversationsStore implements ConversationsPreferencesHost {
	/** Currently active conversation */
	activeConversation = $state<DatabaseConversation | null>(null);

	/** The newest messages of the active conversation's current branch: a window, not the whole chat (`paging` holds how much is above it) */
	activeMessages = $state<DatabaseMessage[]>([]);

	/** Whether the store has been initialized */
	isInitialized = $state(false);

	/** Pages of the sidebar's chats (a scheduled run's chat lives on its job's page, so it never takes a slot). */
	readonly list = new InfiniteList<DatabaseConversation>(
		(cursor) => loadConversationPage(cursor),
		(conversation) => conversation.id,
		(conversation) => conversation.lastModified
	);

	/** The open chat is held a page at a time: `activeMessages` is a window at the newest end of its branch (see chat-paging.svelte.ts). */
	readonly paging = new ChatPaging(
		{
			get: () => this.activeMessages,
			set: (next) => {
				this.activeMessages = next;
				this.above.trim(next.find((m) => m.role !== MessageRole.SYSTEM)); // what an older page brought in is not "above" any more
			}
		},
		fetchPathPage
	);

	/** Per-chat options (MCP overrides, reasoning effort, cwd), composed here. */
	private _preferences = new ConversationPreferences(this);

	/**
	 * Listeners notified with the ids of conversations that were deleted.
	 * Lets dependent stores (e.g. agenticStore) drop per-conversation state
	 * without introducing a circular import back into this store.
	 */
	private conversationDeletionListeners = new Set<(convIds: string[]) => void>();

	/** In-flight init run; shared by concurrent callers, reset on failure to allow retry */
	private initPromise: Promise<void> | null = null;

	/**
	 * Memo of the last findMessageIndex() lookup. Streaming calls it once per
	 * chunk for the same message, so a validated cache hit keeps that O(1)
	 * instead of a linear scan of activeMessages on every token.
	 */
	private lastMessageIndex: { id: string; index: number } | null = null;

	/**
	 * The conversations loaded so far, newest first: the first page, every pinned and grouped chat (their sections
	 * must be whole), and each page the person scrolled to. Never "all of them": see {@link ConversationsStore.list}.
	 */
	get conversations(): DatabaseConversation[] {
		return this.list.items;
	}

	get preferences() {
		return this._preferences;
	}

	/** The branch above the window, read once, for what counts the chat (C-243). */
	private readonly above = new BranchAbove();

	/**
	 * The whole current branch for COUNTING (the Context tab, the compact button, a summary's size before): the older messages read once, then the window.
	 * Not for drawing. Until the older part is read it is the window alone.
	 */
	get branchForCounts(): DatabaseMessage[] {
		const first = this.activeMessages.find((m) => m.role !== MessageRole.SYSTEM);
		const older = this.above.before(first, this.activeMessages);

		if (older.length === 0) return this.activeMessages;

		// the system prompt opens the branch: when the window holds it, it goes ahead of what lies above the window
		const lead = this.activeMessages.findIndex((m) => m.role !== MessageRole.SYSTEM);
		const system = lead < 0 ? this.activeMessages : this.activeMessages.slice(0, lead);

		return [...system, ...older, ...this.activeMessages.slice(system.length)];
	}

	/** A message was deleted for good (the system prompt placeholder): it stops being counted from above the window. */
	forgetAbove(id: string): void {
		this.above.forget(id);
	}

	/** Resolves when the older part of the branch is read. */
	branchAboveReady(): Promise<void> {
		return this.above.ready();
	}

	private readAbove(): void {
		void this.above.refresh(
			this.paging.hasOlder,
			() => this.activePath(),
			() => this.activeMessages.find((m) => m.role !== MessageRole.SYSTEM)
		);
	}

	/** The chat's system prompt: in the window, or held apart when it sits above the window. */
	get systemMessage(): DatabaseMessage | undefined {
		return (
			this.activeMessages.find((m) => m.role === MessageRole.SYSTEM) ??
			this.paging.system ??
			undefined
		);
	}

	set conversations(next: DatabaseConversation[]) {
		this.list.items = next;
	}

	/**
	 * The WHOLE current branch of the open chat, oldest first: what the model must read and what a compaction or a prompt change works on.
	 * `activeMessages` is only the window drawn on screen (C-106), so anything that builds a request or stores a result must use this.
	 * The window's own copies are used where it holds a message (a reply that is streaming is not in the database yet). A chat that is
	 * all in the window needs no read.
	 */
	async activePath(): Promise<DatabaseMessage[]> {
		const conversation = this.activeConversation;
		const held = [...this.activeMessages];

		if (!conversation || !this.paging.hasOlder) return held;

		const all = await DatabaseService.getConversationMessages(conversation.id);
		const leaf = held.at(-1)?.id ?? conversation.currNode;

		if (!leaf) return held;

		const live = new Map(held.map((m) => [m.id, m] as const));

		return filterByLeafNodeId(all, leaf, false).map(
			(m) => live.get(m.id) ?? m
		) as DatabaseMessage[];
	}

	/**
	 * Adds a message to the active messages array
	 */
	addMessageToActive(message: DatabaseMessage): void {
		this.paging.supersede(); // a branch switch still loading must not put the old window back over this
		this.activeMessages.push(message);
	}

	/**
	 * Applies a field update to a conversation row, mirroring it into both the
	 * conversations list and the active conversation when it is the target.
	 * Shared by the rename/pin/preferences flows so no caller can forget to
	 * mirror one side.
	 */
	applyConversationUpdate(id: string, updates: Partial<DatabaseConversation>): void {
		const convIndex = this.conversations.findIndex((c) => c.id === id);

		if (convIndex !== -1) {
			const target = this.conversations[convIndex] as unknown as Record<string, unknown>;

			for (const [key, value] of Object.entries(updates)) {
				if (target[key] !== value) target[key] = value;
			}
		}

		if (this.activeConversation?.id === id) {
			// field-wise, not object replacement: effects that track the active
			// conversation identity would otherwise refire on every rename or pin
			const target = this.activeConversation as unknown as Record<string, unknown>;

			for (const [key, value] of Object.entries(updates)) {
				if (target[key] !== value) target[key] = value;
			}
		}
	}

	/**
	 * Derives a conversation title from its first message content and applies
	 * it, honoring the title-generation setting. Shared by every flow that
	 * edits or creates the first user message.
	 */
	async applyTitleFromContent(convId: string, content: string): Promise<void> {
		await this.updateConversationName(
			convId,
			generateConversationTitle(content, Boolean(settingsStore.config.titleGenerationUseFirstLine))
		);
	}

	/**
	 * Deletes multiple conversations in sequence.
	 * Mirrors deleteConversation() per-id; navigates to the new-chat screen only
	 * if the currently-open chat was among the deleted ones.
	 * @param convIds - Conversation IDs to delete
	 */
	async bulkDeleteConversations(convIds: string[]): Promise<void> {
		if (convIds.length === 0) return;

		try {
			const idsToRemove = new SvelteSet(convIds);
			// Collect all descendants recursively so the local cache stays consistent
			// even when deleteWithForks is omitted.
			const queue = [...convIds];

			while (queue.length > 0) {
				const parentId = queue.pop()!;

				for (const c of this.conversations) {
					if (c.forkedFromConversationId === parentId && !idsToRemove.has(c.id)) {
						idsToRemove.add(c.id);
						queue.push(c.id);
					}
				}
			}

			const activeWasDeleted =
				this.activeConversation !== null && idsToRemove.has(this.activeConversation.id);

			await DatabaseService.bulkDeleteConversations([...idsToRemove]);

			for (const id of idsToRemove) forgetHeldPins(id);

			this.conversations = this.conversations.filter((c) => !idsToRemove.has(c.id));
			this.notifyConversationsDeleted([...idsToRemove]);

			if (activeWasDeleted) {
				const activeId = this.activeConversation!.id;

				tabsStore.removeTabs([...idsToRemove].filter((id) => id !== activeId));
				this.clearActiveConversation();
				await tabsStore.closeConversation(activeId);
			} else {
				tabsStore.removeTabs([...idsToRemove]);
			}

			toast.success(
				idsToRemove.size === 1
					? 'Conversation deleted'
					: `${idsToRemove.size} conversations deleted`
			);
		} catch (error) {
			console.error('Failed to bulk delete conversations:', error);
			toast.error('Failed to delete conversations');
		}
	}

	/**
	 * Bundles the given conversations into a single zip archive and triggers a
	 * browser download (one JSONL file per conversation).
	 * @param convIds - Conversation IDs to export
	 */
	async bulkExportConversations(convIds: string[]): Promise<void> {
		if (convIds.length === 0) return;

		try {
			const exported = await this.getConversationsForExport(convIds);

			if (exported.length === 0) {
				toast.error('No conversations to export');

				return;
			}

			ConversationTransferService.downloadConversationsArchive(exported);

			toast.success(
				exported.length === 1
					? 'Conversation exported'
					: `${exported.length} conversations exported`
			);
		} catch (error) {
			console.error('Failed to bulk export conversations:', error);
			toast.error('Failed to export conversations');
		}
	}

	/**
	 * Sets the archived state of each conversation, filing them away out of the
	 * sidebar's sections or bringing them back. A chat's pin and group are kept
	 * as they are, so restoring one puts it back where it was.
	 *
	 * @param convIds - Conversation IDs to set
	 * @param archived - True to file them away, false to bring them back
	 */
	async bulkSetConversationsArchived(convIds: string[], archived: boolean): Promise<void> {
		if (convIds.length === 0) return;

		try {
			const ids = [
				...new Set(
					(await Promise.all(convIds.map((id) => DatabaseService.getForkFamily(id)))).flat()
				)
			];

			await DatabaseService.bulkSetConversationsArchived(ids, archived);

			for (const id of ids) this.applyConversationUpdate(id, { archived });

			// the toast counts the whole family the write took, not just the clicked chats
			if (ids.length === 1) {
				toast.success(archived ? 'Conversation archived' : 'Conversation restored');

				return;
			}

			toast.success(
				archived ? `Archived ${ids.length} conversations` : `Restored ${ids.length} conversations`
			);
		} catch (error) {
			console.error('Failed to bulk set archived state:', error);
			toast.error(archived ? 'Failed to archive conversations' : 'Failed to restore conversations');
		}
	}

	/**
	 * Toggles the pinned state of each conversation individually. A chat that
	 * becomes pinned is brought back from the archive, as Pinned shows none.
	 * Mixed-pin selections are intentionally not normalised here; the bulk
	 * action UI surfaces them as a disabled mixed-state instead.
	 * @param convIds - Conversation IDs to toggle
	 */
	async bulkToggleConversationPin(convIds: string[]): Promise<void> {
		if (convIds.length === 0) return;

		try {
			const now = Date.now();
			const updates = await DatabaseService.bulkToggleConversationPins(convIds, now);

			for (const [convId, newPinned] of updates) {
				// a pinned chat shows under Pinned, which files no archived chat away
				this.applyConversationUpdate(
					convId,
					newPinned
						? { archived: false, pinned: true, pinnedAt: now }
						: { pinned: false, pinnedAt: undefined }
				);
			}

			toast.success(
				convIds.length === 1
					? 'Conversation pin toggled'
					: `Updated pin state for ${convIds.length} conversations`
			);
		} catch (error) {
			console.error('Failed to bulk toggle pin:', error);
			toast.error('Failed to update pin state');
		}
	}

	/**
	 * Clears the active conversation and messages.
	 */
	clearActiveConversation(): void {
		this.activeConversation = null;
		this.activeMessages = [];
		this.paging.reset();
		this.above.clear();
		// reload defaults so new chats inherit persisted state
		this.preferences.resetPending();
	}

	/**
	 * Creates a new conversation and navigates to it
	 * @param name - Optional name for the conversation
	 * @param draft - Optional input draft to carry over to the new conversation
	 * @returns The ID of the created conversation
	 */
	async createConversation(
		name?: string,
		draft?: { message: string; files: ChatUploadedFile[] }
	): Promise<string> {
		const conversationName = name || `Chat ${new Date().toLocaleString()}`;

		// The desktop app's opened folder is the default working directory of a new chat,
		// so the file tools start in the project without a pick each time. It is only a
		// default for this chat's `cwd`: the folder is never described to any other chat.
		await ensureLearningMemory();
		const opened = this.preferences.pendingCwd ?? (await workspaceState())?.path ?? undefined;
		// The tool policy is seeded from the current defaults: edits made inside
		// the conversation afterwards live on its row and do not flow back into
		// the defaults. Working directory picked on the new-chat screen gets
		// threaded in here too, then cleared so it doesn't bleed onto subsequent
		// new chats.
		const conversation = await DatabaseService.createConversation(conversationName, {
			cwd: opened,
			reasoningEffort: this.preferences.pendingReasoningEffort,
			...(this.preferences.pendingWorkspaceId
				? { workspaceId: this.preferences.pendingWorkspaceId }
				: {}),
			...this.preferences.getToolPolicySnapshot()
		});

		// Nothing chosen for this chat: give it a folder of its own, recorded like any other, so the first
		// message tells the model where it works (and its tools never fall back to llama-server's folder).
		if (!conversation.cwd) {
			const own = await chatFolderFor(conversation.id);

			if (own) {
				conversation.cwd = own;
				await DatabaseService.updateConversation(conversation.id, { cwd: own });
			}
		}

		// facts pinned before the first message belong to this chat: given to the store now, before the first request reads the pins
		for (const text of takePendingFacts()) {
			try {
				await addPin(conversation.id, text);
			} catch (error) {
				toast.warning(`Could not pin "${text.slice(0, 40)}": ${describeError(error)}`);
			}
		}

		this.preferences.pendingCwd = null;
		this.preferences.pendingWorkspaceId = null;

		this.conversations = [conversation, ...this.conversations];
		// a picture opened in the side panel from the new-chat page belongs to this chat, by id, before the page moves to it
		sidePanel.draftBecame(conversation.id);
		this.activeConversation = conversation;
		this.activeMessages = [];
		this.paging.begin(conversation.id);
		this.above.clear(); // the chat just left must not be counted in this one

		if (draft) {
			draftMessagesStore.saveDraftMessage(conversation.id, draft.message, draft.files);
		}

		await goto(RouterService.chat(conversation.id));

		// the draft moved to the new conversation, so drop the copy saved for the new-chat screen
		if (draft) {
			draftMessagesStore.clearDraftMessage(undefined);
		}

		return conversation.id;
	}

	/**
	 * Deletes all conversations and their messages
	 */
	async deleteAll(): Promise<void> {
		try {
			const allConversations = await DatabaseService.getAllConversations();
			const allIds = allConversations.map((c) => c.id);

			await DatabaseService.bulkDeleteConversations(allIds);
			for (const id of allIds) forgetHeldPins(id);

			this.clearActiveConversation();
			this.conversations = [];
			tabsStore.clear();
			this.notifyConversationsDeleted(allIds);

			toast.success('All conversations deleted');

			await goto(resolve(ROUTES.START));
		} catch (error) {
			console.error('Failed to delete all conversations:', error);
			toast.error('Failed to delete conversations');
		}
	}

	/**
	 * Deletes a conversation and all its messages
	 * @param convId - The conversation ID to delete
	 */
	async deleteConversation(convId: string, options?: { deleteWithForks?: boolean }): Promise<void> {
		try {
			await DatabaseService.deleteConversation(convId, options);
			forgetHeldPins(convId);
			sidePanel.forget(convId);

			if (options?.deleteWithForks) {
				// Collect all descendants recursively
				const idsToRemove = new SvelteSet([convId]);
				const queue = [convId];

				while (queue.length > 0) {
					const parentId = queue.pop()!;

					for (const c of this.conversations) {
						if (c.forkedFromConversationId === parentId && !idsToRemove.has(c.id)) {
							idsToRemove.add(c.id);
							queue.push(c.id);
						}
					}
				}
				for (const id of idsToRemove) {
					forgetHeldPins(id);
					sidePanel.forget(id);
				}
				this.conversations = this.conversations.filter((c) => !idsToRemove.has(c.id));

				if (this.activeConversation && idsToRemove.has(this.activeConversation.id)) {
					const activeId = this.activeConversation.id;

					tabsStore.removeTabs([...idsToRemove].filter((id) => id !== activeId));
					this.clearActiveConversation();
					await tabsStore.closeConversation(activeId);
				} else {
					tabsStore.removeTabs([...idsToRemove]);
				}

				this.notifyConversationsDeleted([...idsToRemove]);
			} else {
				// Reparent direct children to deleted conv's parent (or promote to top-level)
				const deletedConv = this.conversations.find((c) => c.id === convId);
				const newParent = deletedConv?.forkedFromConversationId;

				this.conversations = this.conversations
					.filter((c) => c.id !== convId)
					.map((c) =>
						c.forkedFromConversationId === convId
							? { ...c, forkedFromConversationId: newParent }
							: c
					);

				if (this.activeConversation?.id === convId) {
					this.clearActiveConversation();
					await tabsStore.closeConversation(convId);
				} else {
					tabsStore.removeTabs([convId]);
				}

				this.notifyConversationsDeleted([convId]);
			}
		} catch (error) {
			console.error('Failed to delete conversation:', error);
		}
	}

	/**
	 * Downloads a single conversation as a JSONL file, serializing the full message tree.
	 * @param convId - The conversation ID to download
	 */
	async downloadConversation(convId: string): Promise<void> {
		const [exportedConversation] = await this.getConversationsForExport([convId]);

		if (!exportedConversation) return;

		ConversationTransferService.downloadConversationFile(exportedConversation);
	}

	/**
	 * Finds the index of a message in active messages.
	 *
	 * The last lookup is memoized and reused when it still validates against
	 * the current array (same id at the same position), which covers the
	 * streaming hot path where the same message is looked up on every chunk
	 * while the array itself only mutates by field. Any structural change
	 * (splice, reassignment, reordering) fails validation and falls back to a
	 * full scan.
	 */
	findMessageIndex(messageId: string): number {
		const last = this.lastMessageIndex;
		const messages = this.activeMessages;

		if (
			last &&
			last.id === messageId &&
			last.index >= 0 &&
			last.index < messages.length &&
			messages[last.index]?.id === messageId
		) {
			return last.index;
		}

		const index = messages.findIndex((m) => m.id === messageId);

		this.lastMessageIndex = { id: messageId, index };

		return index;
	}

	/**
	 * Forks a conversation at a specific message, creating a new conversation
	 * containing messages from root up to the target message, then navigates to it.
	 *
	 * @param messageId - The message ID to fork at
	 * @param options - Fork options (name and whether to include attachments)
	 * @returns The new conversation ID, or null if fork failed
	 */
	async forkConversation(
		messageId: string,
		options: { name: string; includeAttachments: boolean }
	): Promise<string | null> {
		if (!this.activeConversation) return null;

		try {
			const newConv = await DatabaseService.forkConversation(
				this.activeConversation.id,
				messageId,
				options
			);

			this.conversations = [newConv, ...this.conversations];

			// the fork starts with the pins the source has now (the store copies them as hand pins)
			await copyPins(this.activeConversation.id, newConv.id).catch((error: unknown) =>
				toast.warning(`The pins were not copied to the fork. ${describeError(error)}`)
			);

			await goto(RouterService.chat(newConv.id));

			toast.success('Conversation forked');

			return newConv.id;
		} catch (error) {
			console.error('Failed to fork conversation:', error);
			toast.error('Failed to fork conversation');

			return null;
		}
	}

	/**
	 * Gets ALL messages of a conversation, every branch. For ACTIONS that need the whole tree (send, regenerate, edit, delete, compaction,
	 * branch switch, export, share) and never for what is drawn: the screen holds a window of the branch (`paging`, C-106).
	 * @param convId - The conversation ID
	 * @returns Array of messages
	 */
	async getConversationMessages(convId: string): Promise<DatabaseMessage[]> {
		return await DatabaseService.getConversationMessages(convId);
	}

	/**
	 * Gets conversations and their messages from the database for export.
	 * @param convIds - Conversation IDs
	 * @returns List of conversations with messages, ordered by the input IDs
	 */
	async getConversationsForExport(convIds: string[]): Promise<ExportedConversation[]> {
		const fetched = await DatabaseService.getConversationsWithMessages(convIds);

		return convIds
			.map((id) => fetched.get(id))
			.filter((entry): entry is ExportedConversation => entry !== undefined);
	}

	/**
	 * Imports conversations from provided data (without file picker)
	 * @param data - Array of conversation data with messages
	 * @returns The conversations written to the database and the ones skipped
	 */
	async importConversationsData(
		data: ExportedConversations
	): Promise<{ imported: DatabaseConversation[]; skipped: DatabaseConversation[] }> {
		// exports can predate search_chats or come from another device, keep it off like for existing chats
		const result = await DatabaseService.importConversations(
			(Array.isArray(data) ? data : [data]).map(({ conv, messages }) => ({
				conv: { ...conv, disabledTools: withSearchChatsDisabled(conv.disabledTools) },
				messages
			}))
		);

		await this.loadConversations();

		return result;
	}

	/**
	 * Initialize the store by loading conversations from database.
	 * Safe to call multiple times: concurrent callers share a single run,
	 * and a failed run can be retried by calling again.
	 */
	initialize(): Promise<void> {
		if (!browser) return Promise.resolve();

		if (this.initPromise) return this.initPromise;

		this.initPromise = (async () => {
			try {
				await MigrationService.runAllMigrations();
				await this.loadConversations();
				this.isInitialized = true;
			} catch (error) {
				console.error('Failed to initialize conversations:', error);
				this.initPromise = null;
			}
		})();

		return this.initPromise;
	}

	/**
	 * Loads a specific conversation and its messages
	 * @param convId - The conversation ID to load
	 * @returns True if it was loaded, false if the store answered and the chat is not there. A store that cannot answer THROWS,
	 * so the caller shows an error with Retry instead of saying the chat is gone.
	 */
	async loadConversation(convId: string): Promise<boolean> {
		const conversation = await DatabaseService.getConversation(convId);

		if (!conversation) {
			return false;
		}

		// Drop any cwd the user drafted on the empty new-chat screen -
		// it doesn't belong to this conversation.
		this.preferences.pendingCwd = null;
		this.preferences.pendingWorkspaceId = null;

		// the newest page of the chat's branch; the conversation and its messages are set in one sync block so effects never
		// see the new conversation with the previous conversation's messages
		const page = await this.paging.open(convId, () => {
			this.activeConversation = conversation;
		});

		// null: another chat was opened while this one was coming; that call owns the screen
		if (!page) return true;

		this.readAbove();

		return true;
	}

	/**
	 * Loads the first page of conversations (plus every pinned and grouped one) from the database
	 */
	async loadConversations(): Promise<void> {
		await this.list.loadFirst();

		if (this.list.error) throw new Error(this.list.error);
	}

	/** Adds the next page of older chats to the sidebar. */
	async loadMoreConversations(): Promise<void> {
		await this.list.loadMore();
	}

	/**
	 * Navigates to a specific sibling branch by updating currNode and refreshing messages.
	 * @param siblingId - The sibling message ID to navigate to
	 */
	async navigateToSibling(siblingId: string): Promise<void> {
		if (!this.activeConversation) return;

		// an action, not a render: it reads the whole chat once, to find the branch's end and to tell whether the first question changed
		// (the window may not hold the chat's first message)
		const allMessages = await DatabaseService.getConversationMessages(this.activeConversation.id);
		const rootMessage = allMessages.find((m) => m.type === 'root' && m.parent === null);
		const currentPath = this.activeConversation.currNode
			? filterByLeafNodeId(allMessages, this.activeConversation.currNode, false)
			: [];
		const currentFirstUserMessage = currentPath.find(
			(m) => m.role === MessageRole.USER && m.parent === rootMessage?.id
		);
		const currentLeafNodeId = findLeafNode(allMessages, siblingId);

		await DatabaseService.updateCurrentNode(this.activeConversation.id, currentLeafNodeId);
		this.activeConversation.currNode = currentLeafNodeId;
		await this.paging.reload(true);
		this.readAbove();

		if (rootMessage) {
			const newFirstUserMessage = filterByLeafNodeId(allMessages, currentLeafNodeId, false).find(
				(m) => m.role === MessageRole.USER && m.parent === rootMessage.id
			);

			if (
				newFirstUserMessage &&
				newFirstUserMessage.content.trim() &&
				(!currentFirstUserMessage ||
					newFirstUserMessage.id !== currentFirstUserMessage.id ||
					newFirstUserMessage.content.trim() !== currentFirstUserMessage.content.trim())
			) {
				await this.applyTitleFromContent(this.activeConversation.id, newFirstUserMessage.content);
			}
		}
	}

	/**
	 * Registers a listener invoked with the ids of deleted conversations.
	 * Returns an unsubscribe function.
	 */
	onConversationsDeleted(listener: (convIds: string[]) => void): () => void {
		this.conversationDeletionListeners.add(listener);

		return () => this.conversationDeletionListeners.delete(listener);
	}

	/**
	 * Start a fresh chat by navigating to the bare `#/` new-chat screen.
	 *
	 * @param options.inNewTab - With Conversation tabs on, open it in a tab of
	 *   its own, like the tab bar's "+", so the open chat keeps its tab
	 */
	async openNewChat({ inNewTab = false } = {}): Promise<void> {
		if (inNewTab && settingsStore.config.conversationTabs)
			await tabsStore.openInNewTab(NEW_CHAT_TAB_ID);

		this.clearActiveConversation();
		await goto(resolve(ROUTES.START));
	}

	/**
	 * Refreshes active messages based on currNode after branch navigation.
	 */
	async refreshActiveMessages(): Promise<void> {
		if (!this.activeConversation) return;

		await this.paging.reload();
		this.readAbove();
	}

	/**
	 * Removes a message from active messages by index
	 */
	removeMessageAtIndex(index: number): DatabaseMessage | undefined {
		if (index !== -1) {
			this.paging.supersede();

			return this.activeMessages.splice(index, 1)[0];
		}

		return undefined;
	}

	/**
	 * Files a conversation away out of the sidebar's sections, or brings it back, with its
	 * whole fork family so a family never splits across the archive. Archiving keeps the
	 * chats' pin and group, so restoring puts them back where they were; a chat's menu, or
	 * writing in it again, is what restores it.
	 *
	 * @param convId - The conversation to file away or bring back
	 * @param archived - True to archive, false to restore
	 */
	async setConversationArchived(convId: string, archived: boolean): Promise<void> {
		try {
			const ids = await DatabaseService.getForkFamily(convId);

			await DatabaseService.bulkSetConversationsArchived(ids, archived);

			for (const id of ids) this.applyConversationUpdate(id, { archived });
		} catch (error) {
			console.error('Failed to archive conversation:', error);
		}
	}

	/**
	 * Removes messages from active messages starting at an index
	 */
	sliceActiveMessages(startIndex: number): void {
		this.paging.supersede();
		this.activeMessages = this.activeMessages.slice(0, startIndex);
	}

	/**
	 * Toggles the pinned status of a conversation. Pinning one that is archived
	 * brings it back, since the Pinned section is where a pinned chat shows.
	 *
	 * @param convId - The conversation ID to toggle
	 * @returns The new pinned status
	 */
	async toggleConversationPin(convId: string): Promise<boolean> {
		try {
			const now = Date.now();
			const newPinnedState = await DatabaseService.toggleConversationPin(convId, now);

			if (newPinnedState && this.conversations.find((c) => c.id === convId)?.archived)
				await this.setConversationArchived(convId, false);

			this.applyConversationUpdate(
				convId,
				newPinnedState ? { pinned: true, pinnedAt: now } : { pinned: false, pinnedAt: undefined }
			);

			return newPinnedState;
		} catch (error) {
			console.error('Failed to toggle conversation pin:', error);

			return false;
		}
	}

	/**
	 * Updates the name of a conversation.
	 * @param convId - The conversation ID to update
	 * @param name - The new name for the conversation
	 */
	async updateConversationName(convId: string, name: string): Promise<void> {
		try {
			await DatabaseService.updateConversation(convId, { name });

			this.applyConversationUpdate(convId, { name });
		} catch (error) {
			console.error('Failed to update conversation name:', error);
		}
	}

	/**
	 * Marks a conversation as recently active: stamps lastModified (persisted)
	 * and moves it to the top of the list. Only message-activity flows call
	 * this; metadata updates (rename, pin, settings) do not.
	 *
	 * @param convId - Conversation that produced the activity, defaults to the active one
	 */
	updateConversationTimestamp(convId?: string): void {
		const targetId = convId ?? this.activeConversation?.id;

		if (!targetId) return;

		const now = Date.now();
		const chatIndex = this.conversations.findIndex((c) => c.id === targetId);

		if (chatIndex !== -1) {
			this.conversations[chatIndex].lastModified = now;
			const updatedConv = this.conversations.splice(chatIndex, 1)[0];

			this.conversations = [updatedConv, ...this.conversations];
		} else if (this.activeConversation?.id === targetId) {
			// an older chat, not in the pages loaded yet, was just written in: it goes to the top
			this.list.prepend({ ...this.activeConversation, lastModified: now });
		}

		if (this.activeConversation?.id === targetId) {
			this.activeConversation.lastModified = now;
		}

		DatabaseService.updateConversation(targetId, { lastModified: now }).catch((error) =>
			console.error('Failed to update conversation timestamp:', error)
		);
	}

	/**
	 * Updates the current node of the active conversation
	 * @param nodeId - The new current node ID
	 */
	async updateCurrentNode(nodeId: string): Promise<void> {
		const conversationId = this.activeConversation?.id;

		if (!conversationId) return;

		await DatabaseService.updateCurrentNode(conversationId, nodeId);

		// the active conversation can change or close during the write
		if (this.activeConversation?.id === conversationId) this.activeConversation.currNode = nodeId;
	}

	/**
	 * Updates a message at a specific index in active messages
	 */
	updateMessageAtIndex(index: number, updates: Partial<DatabaseMessage>): void {
		const message = index === -1 ? undefined : this.activeMessages[index];

		if (!message) return;

		// Assign field by field rather than replacing the object. Replacing it
		// changes the array slot, which invalidates every consumer that merely
		// walks the list - notably ChatMessages.displayMessages, which rebuilds
		// entries for every message in the conversation. Deep $state proxies make
		// per-field writes fine-grained, so only readers of the changed field wake.
		const target = message as unknown as Record<string, unknown>;

		for (const [key, value] of Object.entries(updates)) {
			if (target[key] !== value) {
				target[key] = value;
			}
		}
	}

	/**
	 *
	 *
	 * Import & Export
	 *
	 *
	 */

	private notifyConversationsDeleted(convIds: string[]): void {
		if (convIds.length === 0) return;

		for (const listener of this.conversationDeletionListeners) {
			listener(convIds);
		}
	}
}

export const conversationsStore = new ConversationsStore();
