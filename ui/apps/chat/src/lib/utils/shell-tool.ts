/**
 * The shell tool, as the app offers it. llama-server no longer serves `exec_shell_command`: the
 * app runs it through the chat store's fence (POST /api/shell/run, see services/shell.service.ts).
 * The schema is the one llama-server had: `command` and `timeout`.
 */
import { BuiltInTool, JsonSchemaType, ToolCallType, ToolSource } from '#lib/enums/index.ts';
import type { ServerToolInfo } from '#lib/types/index.ts';

const SHELL_TOOL: ServerToolInfo = {
	definition: {
		function: {
			description:
				'Run a shell command in the chat folder. It runs inside a fence: it can read the files it is allowed to see, but it can write only in the chat folder and the folders the person approved. A write anywhere else fails with "Operation not permitted". Output is cut to its start and end when it is long.',
			name: BuiltInTool.SERVER_EXEC_SHELL_COMMAND,
			parameters: {
				properties: {
					command: { description: 'The shell command to run', type: JsonSchemaType.STRING },
					timeout: {
						description: 'Stop the command after this many seconds (default 120, at most 600)',
						type: JsonSchemaType.NUMBER
					}
				},
				required: ['command'],
				type: JsonSchemaType.OBJECT
			}
		},
		type: ToolCallType.FUNCTION
	},
	display_name: 'Run command',
	permissions: { write: true },
	tool: BuiltInTool.SERVER_EXEC_SHELL_COMMAND,
	type: ToolSource.SERVER,
	uses_cwd: true
};

/**
 * What llama-server serves, with the fenced shell in place of its own. The shell is offered only
 * when the model server serves a tool that writes (run.sh `TOOLS=all`): read-only and no-tools
 * modes stay read-only and tool-less.
 */
export function withFencedShell(served: ServerToolInfo[]): ServerToolInfo[] {
	const rest = served.filter((info) => info.tool !== BuiltInTool.SERVER_EXEC_SHELL_COMMAND);

	return rest.some((info) => info.permissions.write) ? [...rest, SHELL_TOOL] : rest;
}
