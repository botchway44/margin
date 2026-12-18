/* Moved to the agent core (ui/lib/agent-core, folder-scope.ts), where margin-cli uses the same rule; this path keeps every old import working. */
export {
	blockedPrivatePaths,
	isInside,
	normalizeFolderPath as normalizePath,
	outsidePaths
} from '@margin/agent-core';
export type { FolderScope, PrivateScope } from '@margin/agent-core';
