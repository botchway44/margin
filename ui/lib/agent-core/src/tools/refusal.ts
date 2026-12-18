/** What a headless client refuses, and the words it says: the plan's exact sentence (docs/plans/agent-core-cli.md section 4, "Refusal"). One place for every client. */
import { BuiltInTool } from '../enums.js';
import type { Need } from './types.js';

export const CLIENT_NAME = 'margin-cli';

export function refusalText(tool: string, need: Need | string): string {
	return `Not available in ${CLIENT_NAME}: ${tool} needs ${need}, which this headless run does not have. Answer from what you can read, or say you cannot.`;
}

const APPROVAL_TOOLS: readonly string[] = [BuiltInTool.SERVER_WRITE_FILE, BuiltInTool.SERVER_EDIT_FILE, BuiltInTool.SERVER_EXEC_SHELL_COMMAND, BuiltInTool.SERVER_BACKGROUND_TASK];
const BROWSER_TOOLS: readonly string[] = [BuiltInTool.BROWSER_RUN_JAVASCRIPT, BuiltInTool.BROWSER_READ_MEDIA, BuiltInTool.SERVER_GET_INFO];

/** What a tool that has no executor here would need from the person. */
export function needFor(tool: string): Need {
	if (APPROVAL_TOOLS.includes(tool)) return 'approvals';

	if (BROWSER_TOOLS.includes(tool) || /^(browser|web|page)_/.test(tool)) return 'the browser';

	if (tool.startsWith('board_') || tool.startsWith('task_')) return 'the board';

	if (tool.startsWith('sandbox_') || tool.startsWith('schedule_')) return 'approvals';

	if (tool.startsWith('computer_') || tool.startsWith('screen_')) return 'computer control';

	return 'a connector';
}
