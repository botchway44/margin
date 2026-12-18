/* Enums the agent core and the app share. The app re-exports them from its own enum files, so there is one definition. */

/**
 * Message roles for chat messages.
 */
export enum MessageRole {
	ASSISTANT = 'assistant',
	SYSTEM = 'system',
	TOOL = 'tool',
	USER = 'user'
}

/**
 * Message types for different content kinds.
 */
export enum MessageType {
	COMPACTION = 'compaction',
	ROOT = 'root',
	SYSTEM = 'system',
	TEXT = 'text',
	THINK = 'think'
}

/**
 * Content part types for API chat message content.
 */
export enum ContentPartType {
	IMAGE_URL = 'image_url',
	INPUT_AUDIO = 'input_audio',
	INPUT_VIDEO = 'input_video',
	TEXT = 'text'
}

/**
 * Attachment type enum for database message extras
 */
export enum AttachmentType {
	AUDIO = 'AUDIO',
	IMAGE = 'IMAGE',
	LEGACY_CONTEXT = 'context', // Legacy attachment type for backward compatibility
	MCP_PROMPT = 'MCP_PROMPT',
	MCP_RESOURCE = 'MCP_RESOURCE',
	PDF = 'PDF',
	/** words, an area or a drawing the person selected in the side panel (docs/plans/select-and-ask.md 3.5) */
	SELECTION = 'SELECTION',
	TEXT = 'TEXT',
	VIDEO = 'VIDEO'
}

/**
 * OpenAI-compatible tool call type.
 */
export enum ToolCallType {
	FUNCTION = 'function'
}

/**
 * JSON Schema types used in MCP tool definitions
 */
export enum JsonSchemaType {
	ARRAY = 'array',
	BOOLEAN = 'boolean',
	NUMBER = 'number',
	OBJECT = 'object',
	STRING = 'string'
}

export enum ToolSource {
	BROWSER = 'browser',
	CUSTOM = 'custom',
	MCP = 'mcp',
	SERVER = 'server'
}

/**
 * Wire-format identifiers for server and browser tools. The string
 * value matches what the model emits in tool call names, so comparing
 * against `BuiltInTool.SERVER_READ_FILE` is equivalent to comparing
 * against the raw `'read_file'` literal - the enum just keeps the two in
 * lock-step and gives TypeScript a single source of truth for autocomplete
 * / rename support.
 *
 * The `SERVER_` / `BROWSER_` prefixes mirror the tool's primary source
 * (llama-server vs llama-ui). `get_info` is the exception: it is served by
 * the server, but llama-ui falls back to a browser implementation when the
 * server does not provide it, so it can surface under both categories in
 * the UI while keeping a single wire name.
 */
export enum BuiltInTool {
	BROWSER_GET_DATETIME = 'get_datetime',
	BROWSER_READ_MEDIA = 'read_media',
	BROWSER_RUN_JAVASCRIPT = 'run_javascript',
	BROWSER_SEARCH_CHATS = 'search_chats',
	SERVER_BACKGROUND_TASK = 'background_task',
	SERVER_EDIT_FILE = 'edit_file',
	SERVER_EXEC_SHELL_COMMAND = 'exec_shell_command',
	SERVER_FILE_GLOB_SEARCH = 'file_glob_search',
	SERVER_GET_INFO = 'get_info',
	SERVER_GREP_SEARCH = 'grep_search',
	SERVER_READ_FILE = 'read_file',
	SERVER_WRITE_FILE = 'write_file'
}

/** Wire values of the `search_chats` `message_selection` parameter */
export enum SearchChatsMessageSelection {
	EARLIEST = 'earliest',
	LATEST = 'latest',
	MATCHING = 'matching'
}

/** Wire values of the `search_chats` `order_timestamp` parameter */
export enum SearchChatsOrder {
	ASC = 'asc',
	DESC = 'desc'
}

export enum FileTypeAudio {
	MP3 = 'mp3',
	WAV = 'wav',
	WEBM = 'webm'
}

/**
 * Reasoning format options for API requests.
 */
export enum ReasoningFormat {
	AUTO = 'auto',
	NONE = 'none'
}

/**
 * Reasoning effort levels for thinking models.
 * A level the chat template honors is sent as reasoning_effort, the others map to token budgets.
 */
export enum ReasoningEffort {
	DEFAULT = 'default',
	HIGH = 'high',
	LOW = 'low',
	MAX = 'max',
	MEDIUM = 'medium',
	MINIMAL = 'minimal',
	OFF = 'off',
	XHIGH = 'xhigh'
}
