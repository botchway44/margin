import { ToolSource } from '#lib/enums/index.ts';
import { SANDBOX_MACHINE_TOOLS } from '#lib/utils/sandbox-machine-tool.ts';

/** How long a plain tool may take before the loop stops waiting for it and tells the model. */
export const TOOL_TIMEOUT_MS_DEFAULT = 120_000;

/** Tools that run on their own for minutes: a shell command, a connector's call, a task in the sandbox machine. */
export const TOOL_TIMEOUT_MS_LONG = 15 * 60_000;

const LONG_TOOLS: readonly string[] = [
	'exec_shell_command',
	'background_task',
	...SANDBOX_MACHINE_TOOLS
];

/** The time limit of one tool call (the clock does not run while the person decides on the permission card). */
export function toolTimeoutMs(toolName: string, source: ToolSource | null): number {
	return LONG_TOOLS.includes(toolName) || source === ToolSource.MCP
		? TOOL_TIMEOUT_MS_LONG
		: TOOL_TIMEOUT_MS_DEFAULT;
}
