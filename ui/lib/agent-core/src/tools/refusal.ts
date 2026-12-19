/** What a headless client refuses, and the words it says: the plan's exact sentence (the agent-core-cli plan (not in this repo) section 4, "Refusal"). One place for every client. */
import { BuiltInTool } from '../enums.js';
import type { Need } from './types.js';

export const CLIENT_NAME = 'margin-cli';

/** The reason for a tool a headless run could run but did not switch on. */
export const NOT_OFFERED: Need = 'a tool group this run did not switch on';

export function refusalText(tool: string, need: Need | string): string {
	return `Not available in ${CLIENT_NAME}: ${tool} needs ${need}, which this headless run does not have. Answer from what you can read, or say you cannot.`;
}

const APPROVAL_TOOLS: readonly string[] = [BuiltInTool.SERVER_WRITE_FILE, BuiltInTool.SERVER_EDIT_FILE, BuiltInTool.SERVER_EXEC_SHELL_COMMAND, BuiltInTool.SERVER_BACKGROUND_TASK];
const PAGE_TOOLS: readonly string[] = [BuiltInTool.BROWSER_RUN_JAVASCRIPT, 'board_show', 'board_hide'];
const DESKTOP_TOOLS: readonly string[] = ['browser_show', 'browser_upload'];
const CONNECTOR = /^(google|gmail|calendar|drive|sheets|contacts|mcp)[_-]/;

/**
 * What a tool that has no executor here would need (the agent-core-cli-tools plan (not in this repo) section 2 and 3c): the page for `run_javascript` and the board's
 * side panel, the desktop app for the visible browser and computer control, approvals for what the app would ask the person about, a connector for
 * Google and MCP. A tool that a headless run could run but did not switch on (the notebook, tasks, web, files) says so, and names no need it does not have.
 */
export function needFor(tool: string): Need {
	if (PAGE_TOOLS.includes(tool)) return 'the page';

	if (DESKTOP_TOOLS.includes(tool) || tool.startsWith('computer_') || tool.startsWith('screen_')) return 'the desktop app';

	if (APPROVAL_TOOLS.includes(tool)) return 'approvals';

	if (tool.startsWith('board_')) return 'the board';

	if (tool.startsWith('browser_') || tool === BuiltInTool.BROWSER_READ_MEDIA) return 'the browser';

	if (tool.startsWith('sandbox_') || tool.startsWith('schedule_')) return 'approvals';

	if (CONNECTOR.test(tool)) return 'a connector';

	return NOT_OFFERED;
}
