/* Moved to the agent core (ui/lib/agent-core); this path keeps every old import working. */
export {
	SearchChatsError,
	searchChatErrorText,
	withSearchChatsDisabled,
	parseSearchChatsParams,
	patternWords,
	searchChats
} from '@margin/agent-core';
export type {
	SearchChatsParams,
	SearchChatsTimeRange,
	SearchChatsHit,
	SearchChatsLoader
} from '@margin/agent-core';
