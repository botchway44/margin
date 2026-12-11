/**
 * ToolsService - Stateless server tools API layer
 *
 * Fetches the server's /tools listing (plus the app's fenced shell) and runs tools.
 * No reactive state; consumed by toolsStore.
 */

import { API_TOOLS, HEADERS, HOME_TILDE, SEARCH } from '#lib/constants/index.ts';
import { BuiltInTool, GlobSearchType, ToolResponseField } from '#lib/enums/index.ts';
import type { GlobEntry, ServerToolInfo, ToolExecutionResult } from '#lib/types/index.ts';
import { apiFetch, buildCaseInsensitiveGlob, directoriesNamed } from '#lib/utils/index.ts';
import { withFencedShell } from '#lib/utils/shell-tool.ts';

export class ToolsService {
	/**
	 * Execute a server tool on the server.
	 *
	 * @param cwd - Working directory for the tool call, sent as the
	 * x-tool-cwd request header. The server resolves relative paths
	 * against it; the model cannot override it.
	 * @param conversationId - The conversation the call belongs to, sent as the
	 * X-Conversation-Id header: a command it starts can then move to the
	 * background as a task of that conversation.
	 */
	static async executeTool(
		toolName: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
		cwd?: string,
		conversationId?: string
	): Promise<ToolExecutionResult> {
		const result = await apiFetch<Record<string, unknown>>(API_TOOLS.EXECUTE, {
			body: JSON.stringify({ params, tool: toolName }),
			headers: toolHeaders(cwd, conversationId),
			method: 'POST',
			signal
		});

		if (ToolResponseField.ERROR in result) {
			return { content: String(result[ToolResponseField.ERROR]), isError: true };
		}

		if (ToolResponseField.PLAIN_TEXT in result) {
			return { content: String(result[ToolResponseField.PLAIN_TEXT]), isError: false };
		}

		return { content: JSON.stringify(result), isError: false };
	}

	/**
	 * Execute a server tool and return the raw JSON response. Unlike
	 * executeTool, this preserves structured fields (e.g. file_glob_search's
	 * `entries` and `base`) that the flattened ToolExecutionResult drops.
	 *
	 * @param respType - sent as the x-resp-type request header. Only read_file
	 * honors it, with `base64` to get the raw bytes instead of decoded text.
	 */
	static async executeToolRaw(
		toolName: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
		cwd?: string,
		respType?: string
	): Promise<Record<string, unknown>> {
		const headers: Record<string, string> = {};

		if (cwd) headers[HEADERS.X_TOOL_CWD_HEADER] = cwd;

		if (respType) headers[HEADERS.X_RESP_TYPE_HEADER] = respType;

		return apiFetch<Record<string, unknown>>(API_TOOLS.EXECUTE, {
			body: JSON.stringify({ params, tool: toolName }),
			headers: Object.keys(headers).length > 0 ? headers : undefined,
			method: 'POST',
			signal
		});
	}

	/**
	 * Fetch the list of server tools from the server.
	 *
	 * @returns Array of tool definitions in OpenAI-compatible format
	 */
	static async list(): Promise<ServerToolInfo[]> {
		return withFencedShell(await apiFetch<ServerToolInfo[]>(API_TOOLS.LIST));
	}

	/**
	 * Resolve a folder name picked in the browser (a native directory picker
	 * exposes only the leaf name) to a server-side absolute path. Returns every match
	 * (several folders can share a name), none when the server cannot find it.
	 */
	static async resolveDirectoryPaths(
		name: string,
		homeBase: string | null = null
	): Promise<string[]> {
		try {
			const res = await ToolsService.executeToolRaw(BuiltInTool.SERVER_FILE_GLOB_SEARCH, {
				include: buildCaseInsensitiveGlob(name),
				limit: SEARCH.NATIVE_LIMIT,
				max_depth: SEARCH.NATIVE_MAX_DEPTH,
				path: homeBase ?? HOME_TILDE,
				type: GlobSearchType.DIR
			});
			const base = typeof res.base === 'string' ? res.base : '';
			const entries = Array.isArray(res.entries) ? (res.entries as GlobEntry[]) : [];

			return directoriesNamed(base, entries, name);
		} catch {
			return [];
		}
	}
}

/** The headers that tell the server where a tool call runs and which conversation it is for */
function toolHeaders(cwd?: string, conversationId?: string): Record<string, string> {
	const headers: Record<string, string> = {};

	if (cwd) headers[HEADERS.X_TOOL_CWD_HEADER] = cwd;

	if (conversationId) headers[HEADERS.X_CONVERSATION_ID_HEADER] = conversationId;

	return headers;
}
