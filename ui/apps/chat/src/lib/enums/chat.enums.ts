export enum ChatMessageStatsView {
	GENERATION = 'generation',
	READING = 'reading',
	SUMMARY = 'summary',
	TOOLS = 'tools'
}

export enum ChatMessageStatisticsMode {
	GENERATION = 'generation',
	READING = 'reading',
	SWITCHABLE = 'switchable'
}

/**
 * Connection state of a streamed completion, drives the resume status indicator.
 */
export enum StreamConnectionState {
	LOST = 'lost',
	RESUMING = 'resuming',
	STREAMING = 'streaming'
}

/**
 * Reasoning format options for API requests.
 */
export enum ReasoningFormat {
	AUTO = 'auto',
	NONE = 'none'
}

/**
 * Error dialog types for displaying server/timeout errors.
 */
export enum ErrorDialogType {
	SERVER = 'server',
	TIMEOUT = 'timeout'
}

export enum ConversationSelectionMode {
	EXPORT = 'export',
	IMPORT = 'import'
}

/**
 * PDF view mode options for previewing PDF attachments.
 */
export enum PdfViewMode {
	PAGES = 'pages',
	TEXT = 'text'
}

/** How much of a conversation a share uploads. */
export enum ConversationShareScope {
	ALL = 'all',
	UP_TO_MESSAGE = 'up-to-message'
}

export enum ChatFormCommandAction {
	AUTOPINS = 'autopins',
	BOARD = 'board',
	COMPACT = 'compact',
	COPY = 'copy',
	CWD = 'cwd',
	INTERVIEW = 'interview',
	MODEL = 'model',
	MOVE = 'move',
	PIN = 'pin',
	PINS = 'pins',
	PROMPT = 'prompt',
	SYSTEM_MESSAGE = 'system-message',
	UNPIN = 'unpin'
}

export enum FileMentionEntryType {
	DIRECTORY = 'directory',
	FILE = 'file'
}

export { MessageRole, MessageType, ContentPartType } from '@margin/agent-core';
