/* Moved to the agent core (ui/lib/agent-core); this path keeps every old import working. */
export {
	NOTEBOOK_TOOLS,
	toNotebookMessages,
	toNotebookRequest,
	formatNotebookReply,
	buildNotebookToolDefinitions
} from '@margin/agent-core';
export type {
	NotebookToolName,
	NotebookMessage
} from '@margin/agent-core';
