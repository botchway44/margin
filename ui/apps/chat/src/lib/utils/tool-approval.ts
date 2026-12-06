/**
 * How much the app asks before a tool runs. One setting, three levels:
 *
 *   ask     the usual: a prompt before each tool (until "always allow"), and a card when a call leaves the opened folder
 *   folder  tools inside the opened folder run without asking; a call that leaves it still asks (once, never remembered)
 *   all     everything runs without asking, including calls that leave the folder
 *
 * At every level these stay: the chat store's private files are blocked (see folder-scope.ts), the loop guard stops a
 * model that repeats itself, and the run log records what ran. Tools from MCP servers keep their own prompts.
 */
export type ToolApproval = 'ask' | 'folder' | 'all';

export const DEFAULT_TOOL_APPROVAL: ToolApproval = 'all';

export function normalizeApproval(value: unknown): ToolApproval {
	return value === 'ask' || value === 'folder' || value === 'all' ? value : DEFAULT_TOOL_APPROVAL;
}

/**
 * auto          run it, no prompt
 * normal        the usual per-tool prompt (skipped when the tool is always allowed)
 * outside-card  the "reaches outside the opened folder" card
 */
export type ApprovalPlan = 'auto' | 'normal' | 'outside-card';

export function approvalPlan(mode: ToolApproval, leavesFolder: boolean): ApprovalPlan {
	if (mode === 'all') return 'auto';

	if (leavesFolder) return 'outside-card';

	return mode === 'folder' ? 'auto' : 'normal';
}
