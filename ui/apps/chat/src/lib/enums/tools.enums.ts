export enum ToolPermissionDecision {
	/** the signed-in browser's "Allow for this chat" (running code on one site, for this chat only): kept in memory by the agentic store */
	ALLOW_CHAT = 'allow_chat',
	ALWAYS = 'always',
	/** the signed-in browser card's "Always allow everything in the signed-in browser": turns on the one switch in the store */
	ALWAYS_EVERYTHING = 'always_everything',
	ALWAYS_FOLDER = 'always_folder',
	ALWAYS_SERVER = 'always_server',
	DENY = 'deny',
	/** the whiteboard removal card's "Allow removals in this chat": kept in memory by stores/board-removals.svelte.ts */
	ALLOW_REMOVALS_CHAT = 'allow_removals_chat',
	ONCE = 'once'
}

export enum ToolResponseField {
	ERROR = 'error',
	PLAIN_TEXT = 'plain_text_response'
}

/**
 * Entry types accepted by the `file_glob_search` tool's `type` parameter.
 * Mirrors the server-side validation in server-tools.cpp.
 */
export enum GlobSearchType {
	ALL = 'all',
	DIR = 'dir',
	FILE = 'file'
}

/** What a background task is doing, as llama-server names it */
export enum BackgroundTaskStatus {
	EXITED = 'exited',
	RUNNING = 'running',
	STOPPED = 'stopped'
}

/** The events the task panel reads (built from the chat store's polled job list) */
export enum BackgroundTasksServerEvent {
	SNAPSHOT = 'snapshot',
	TASK_EXITED = 'task_exited',
	TASK_OUTPUT = 'task_output',
	TASK_STARTED = 'task_started'
}

export {
	ToolSource,
	BuiltInTool,
	SearchChatsMessageSelection,
	SearchChatsOrder
} from '@margin/agent-core';
