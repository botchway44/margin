/** The tools llama-server runs itself (`POST /tools`): each is one executor over the same request, differing only in name and policy group. */
import { BuiltInTool } from '../enums.js';
import type { JsonObject } from '../json.js';
import { runServerTool } from './http.js';
import type { LlamaPorts, PolicyGroup, ToolContext, ToolExecutor, ToolOutput } from './types.js';

const SERVER_TOOLS: readonly { name: BuiltInTool; group: PolicyGroup }[] = [
	{ group: 'memory', name: BuiltInTool.SERVER_READ_FILE },
	{ group: 'memory', name: BuiltInTool.SERVER_GREP_SEARCH },
	{ group: 'memory', name: BuiltInTool.SERVER_FILE_GLOB_SEARCH },
	{ group: 'files-write', name: BuiltInTool.SERVER_WRITE_FILE },
	{ group: 'files-write', name: BuiltInTool.SERVER_EDIT_FILE },
	{ group: 'info', name: BuiltInTool.SERVER_GET_INFO },
	// llama-server runs the shell itself only when it serves it; the app's fenced shell goes through the store (docs/plans/agent-core-cli-tools.md W6)
	{ group: 'shell', name: BuiltInTool.SERVER_EXEC_SHELL_COMMAND }
];

/** Every tool that runs on llama-server, over the one HTTP request. The server's own definition is what the model is offered. */
export function serverToolExecutors(http: LlamaPorts): ToolExecutor[] {
	return SERVER_TOOLS.map(
		({ group, name }): ToolExecutor => ({
			definition: null,
			execute: (args: JsonObject, ctx: ToolContext): Promise<ToolOutput> =>
				runServerTool(http, { conversationId: ctx.conversationId, cwd: ctx.folder, params: args, signal: ctx.signal, tool: name }),
			group,
			name,
			need: group === 'files-write' || group === 'shell' ? 'approvals' : 'the browser',
			needsDesktop: false,
			needsPage: false
		})
	);
}
