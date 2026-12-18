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

export const DEFAULT_TOOL_APPROVAL: ToolApproval = 'folder';

export function normalizeApproval(value: unknown): ToolApproval {
	return value === 'ask' || value === 'folder' || value === 'all' ? value : DEFAULT_TOOL_APPROVAL;
}

/**
 * auto          run it, no prompt
 * normal        the usual per-tool prompt (skipped when the tool is always allowed)
 * outside-card  the "reaches outside the opened folder" card
 */
export type ApprovalPlan = 'auto' | 'normal' | 'outside-card';

/**
 * `unfencedShell`: the shell call cannot run inside the fence on this Mac, so it asks every time at every level
 * (the usual prompt, no "always allow"); a fence that is there decides the rest.
 */
export function approvalPlan(
	mode: ToolApproval,
	leavesFolder: boolean,
	unfencedShell: boolean
): ApprovalPlan {
	if (unfencedShell) return 'normal';

	if (mode === 'all') return 'auto';

	if (leavesFolder) return 'outside-card';

	return mode === 'folder' ? 'auto' : 'normal';
}

/**
 * Before this setting had a "folder" default, an install that never touched it ran on "all". Such an install keeps
 * that behaviour: the level is stored explicitly (once) and the person gets a one-time note. A new install stores
 * nothing and reads the new default; an install that stored a level keeps it.
 */
export function migrateApproval(
	saved: Record<string, unknown>,
	isFirstVisit: boolean
): { note: boolean; store: ToolApproval | null } {
	if (isFirstVisit || 'toolApproval' in saved) return { note: false, store: null };

	return { note: true, store: 'all' };
}
