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
				'Run a shell command. It starts in the folder opened for the chat, or the chat work folder when none is open. It runs inside a fence: it can read the files it is allowed to see, but it can write only in the chat folder, the opened folder and the folders the person approved. A write anywhere else fails with "Operation not permitted". Output is cut to its start and end when it is long.',
			name: BuiltInTool.SERVER_EXEC_SHELL_COMMAND,
			parameters: {
				properties: {
					background: {
						description:
							'Set true for a command that should keep running after this call, such as a dev server or a watcher. The call returns at once with the first output and a task number; the person sees it under the chat form and can stop it. Do not use it for a command you need the result of.',
						type: JsonSchemaType.BOOLEAN
					},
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

let fencedShellOffered = false;

/** True when the shell the model was offered is the app's fenced one (the agentic store routes it to the store's fence). */
export function fencedShellActive(): boolean {
	return fencedShellOffered;
}

/**
 * What llama-server serves, plus the fenced shell where it applies. Offered only when llama-server serves a
 * tool that writes (run.sh `TOOLS=all`): read-only and no-tools modes stay read-only and tool-less.
 * If llama-server still serves `exec_shell_command`, that is the container runtime (`TOOLS_RUNTIME=docker:*`,
 * run.sh keeps the shell there because it runs inside the container, not on this Mac): it is left alone and
 * the host shell is not added. (A llama-server started by an old run.sh also serves it: the same list, unfenced,
 * as before S7. Owner decision recorded in the PR.)
 */
export function withFencedShell(served: ServerToolInfo[]): ServerToolInfo[] {
	fencedShellOffered = false;

	if (served.some((info) => info.tool === BuiltInTool.SERVER_EXEC_SHELL_COMMAND)) return served;

	if (!served.some((info) => info.permissions.write)) return served;

	fencedShellOffered = true;

	return [...served, SHELL_TOOL];
}
