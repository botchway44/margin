import { AttachmentType, ReasoningEffort, ToolSource } from '#lib/enums/index.ts';
import type { AskKind, AskPlace, AskSource } from '#lib/types/ask.js';
import type { ChatMessageTimings, ChatMessageType, ChatRole } from '#lib/types/chat.js';
import type { MidRunRecord } from '#lib/utils/midrun-record.ts';

/**
 * @deprecated Legacy per-conversation MCP server flags. MCP server enabled
 * state is global now; per-conversation tool policy lives in
 * `disabledTools` / `disabledToolCategories`. Read by the migration only.
 */
export interface McpServerOverride {
	serverId: string;
	enabled: boolean;
}

export interface DatabaseConversation {
	currNode: string | null;
	id: string;
	lastModified: number;
	name: string;
	/** @deprecated See {@link McpServerOverride}. Kept on rows for downgrade compatibility. */
	mcpServerOverrides?: McpServerOverride[];
	thinkingEnabled?: boolean;
	reasoningEffort?: ReasoningEffort;
	cwd?: string;
	/** The workspace (project) the chat lives in; the store sets it when the chat is made. A chat stored before workspaces has none. */
	workspaceId?: string;
	/** Tool keys disabled for this conversation, incl. server-scoped MCP group keys (`mcp:<serverId>`) */
	disabledTools?: string[];
	/** Tool categories disabled for this conversation */
	disabledToolCategories?: ToolSource[];
	forkedFromConversationId?: string;
	/** Out of every sidebar section, found through the search dialog, its pin kept. */
	archived?: boolean;
	pinned?: boolean;
	/** When it was pinned (ms): the Pinned section lists the newest pin first. A chat pinned before pins were timed has none. */
	pinnedAt?: number;
	/** The OLD place of /pin facts. Never written any more: the chat store holds the pins (`pins.jsonl`) and moves this list in once, on its first read. */
	pinnedFacts?: string[];
	/** A run's mid-run summary and its stubbed tool results, kept so a reload mid-run does not redo them (utils/midrun-record.ts). Checked on read; stale or foreign ones are ignored. */
	midRun?: MidRunRecord;
	/** Set on the chat a scheduled run was saved as: it shows the Runs rail and stays out of Recents. */
	scheduledRun?: ScheduledRunRef;
	/** Set on the chat a task was opened as (store taskchat.py): it shows that task's card above the composer. */
	taskId?: string;
}

/** Which run of which scheduled job a conversation holds (written by the chat store). */
export interface ScheduledRunRef {
	job: string;
	run: string;
	at: number;
	manual: boolean;
	status: string;
	/** The chat that made the job; null for a task, a built-in job or a job from before the link. */
	parentConvId?: string | null;
	/** That chat's name when the run chat was built; the link shows the live name from the chats list. */
	parentTitle?: string | null;
}

export interface DatabaseMessageExtraAudioFile {
	type: AttachmentType.AUDIO;
	name: string;
	size?: number;
	base64Data: string;
	mimeType: string;
	/** Recorded in the app as a voice message, as opposed to an uploaded audio file. */
	voice?: true;
	/** What was said, for reading; a model without audio input gets it in place of the audio. */
	transcript?: string;
	/** Normalised 0..1 waveform of the clip; computed from the audio when left out. */
	peaks?: number[];
	durationMs?: number;
}

export interface DatabaseMessageExtraVideoFile {
	type: AttachmentType.VIDEO;
	name: string;
	size?: number;
	base64Data: string;
	mimeType: string;
}

export interface DatabaseMessageExtraImageFile {
	type: AttachmentType.IMAGE;
	name: string;
	size?: number;
	base64Url: string;
}

/**
 * Legacy format from the old UI — pasted content was stored as "context" type
 * @deprecated Use DatabaseMessageExtraTextFile instead
 */
export interface DatabaseMessageExtraLegacyContext {
	type: AttachmentType.LEGACY_CONTEXT;
	name: string;
	size?: number;
	content: string;
}

export interface DatabaseMessageExtraPdfFile {
	type: AttachmentType.PDF;
	base64Data: string;
	name: string;
	size?: number;
	content: string;
	images?: string[];
	processedAsImages: boolean;
}

export interface DatabaseMessageExtraTextFile {
	type: AttachmentType.TEXT;
	name: string;
	size?: number;
	content: string;
}

export interface DatabaseMessageExtraMcpPrompt {
	type: AttachmentType.MCP_PROMPT;
	name: string;
	size?: number;
	serverName: string;
	promptName: string;
	content: string;
	arguments?: Record<string, string>;
}

export interface DatabaseMessageExtraMcpResource {
	type: AttachmentType.MCP_RESOURCE;
	name: string;
	size?: number;
	uri: string;
	serverName: string;
	content: string;
	mimeType?: string;
}

/** A selected thing sent with a message (docs/plans/select-and-ask.md 3.5): the model reads it as ONE fenced block (services/ask-parts.ts), never as a file. */
export interface DatabaseMessageExtraSelection {
	type: AttachmentType.SELECTION;
	/** what the card is called: the file or page and where in it */
	name: string;
	kind: AskKind;
	source: AskSource;
	at: AskPlace;
	quote?: string;
	comment: string;
	cut?: boolean;
	changed?: boolean;
	/** the picture, a data:image/png */
	base64Url?: string;
	width?: number;
	height?: number;
}

/** On every attachment: where the file was taken from, when the desktop app knew (a path as text; display only, never opened, never sent to the model). Readers that do not know the field ignore it. */
export interface DatabaseMessageExtraOrigin {
	origin?: string;
}

export type DatabaseMessageExtra = (
	| DatabaseMessageExtraSelection
	| DatabaseMessageExtraImageFile
	| DatabaseMessageExtraTextFile
	| DatabaseMessageExtraAudioFile
	| DatabaseMessageExtraVideoFile
	| DatabaseMessageExtraPdfFile
	| DatabaseMessageExtraMcpPrompt
	| DatabaseMessageExtraMcpResource
	| DatabaseMessageExtraLegacyContext
) &
	DatabaseMessageExtraOrigin;

export interface DatabaseMessage {
	id: string;
	convId: string;
	type: ChatMessageType;
	timestamp: number;
	role: ChatRole;
	content: string;
	parent: string | null;
	/**
	 * @deprecated - left for backward compatibility
	 */
	thinking?: string;
	/** Reasoning content produced by the model (separate from visible content) */
	reasoningContent?: string;
	/** Serialized JSON array of tool calls made by assistant messages */
	toolCalls?: string;
	/** Chat completion id streamed by the server, used to target realtime control (e.g. end reasoning) */
	completionId?: string;
	/** Tool call ID for tool result messages (role: 'tool') */
	toolCallId?: string;
	/** Working directory the tool call ran with (sent via the x-tool-cwd header), stored per call so the UI can show it accurately even after the conversation cwd changes */
	toolCwd?: string;
	/** Internal flag marking a UI-generated message (e.g. a cwd change). The row is sent to the model as a "user" turn so chat templates accept it; the flag is only read by the renderer. */
	isSynthetic?: boolean;
	/** On a user message: a short fenced note of the pins added or removed since the held pins block (utils/pins-block.ts), sent after the text on every request. */
	pinDelta?: string;
	/** With `pinDelta`: the pins (JSON, id and words) as they were when it was sent. The next note on this branch is measured from it, so editing or branching never loses a note. */
	pinSeen?: string;
	/** Steps a compaction node keeps as written before it, read by the model after its summary */
	kept?: number;
	/** On a compaction node: the tokens the chat held before it and the tokens it left (written when it finishes, beside `kept`); an older node has neither */
	contextBefore?: number;
	contextAfter?: number;
	/** True when either of the two is an estimate and not the server's real count */
	contextApproximate?: boolean;
	/** On a compaction node: the newest lines of the actions ledger the store built from the tool calls it folded (store ledger.py), shown to the model after the summary */
	ledger?: string;
	/** On a compaction node: one line per stored note (the summary tree), with `{dir}` where the notes folder goes, built by the store (memory_tree.py); read by the model instead of the old hint */
	manifest?: string;
	children: string[];
	extra?: DatabaseMessageExtra[];
	timings?: ChatMessageTimings;
	model?: string;
	/** The exact model string the server reported for this reply (the full path, with the quantization file name), saved next to the short `model`. */
	modelPath?: string;
}

export type ExportedConversation = {
	conv: DatabaseConversation;
	messages: DatabaseMessage[];
};

export type ExportedConversations = ExportedConversation | ExportedConversation[];
