/**
 * The seam every tool goes through (the agent-core-cli-tools plan (not in this repo) section 3a). One tool is one `ToolExecutor`: its definition, what it does,
 * which policy group switches it on, and whether it needs the page or the desktop app. The app and margin-cli register the SAME executors; what only
 * the page or the desktop app can do arrives through two optional ports, and a client that does not fill one gets the refusal from here.
 */
import type { JsonObject } from '../json.js';
import type { OpenAIToolDefinition } from '../types.js';

/** What a tool answers with: the text the model reads, and whether it is an error. */
export interface ToolOutput {
	content: string;
	isError: boolean;
}

/** Which switch turns a tool on (the agent-core-cli-tools plan (not in this repo) section 2, "Group / default"). */
export type PolicyGroup =
	| 'memory'
	| 'files-write'
	| 'info'
	| 'shell'
	| 'sandbox'
	| 'schedule'
	| 'tasks'
	| 'web'
	| 'board'
	| 'browser-hidden'
	| 'browser-visible'
	| 'connector'
	| 'computer';

/** What a refused call says it needs. The first six are the plan's words; the page and the desktop app are for what only they can do; the last is for a tool that was simply not switched on. */
export type Need = 'approvals' | 'the browser' | 'the board' | 'a connector' | 'computer control' | 'the page' | 'the desktop app' | 'a tool group this run did not switch on';

/**
 * Everything a tool does over the network goes through these, so the code never reaches a global: the app fills them from its settings and the
 * page token, margin-cli from its flags.
 */
export interface LlamaPorts {
	/** The fetch function every call uses. */
	fetch: typeof fetch;
	/** The full address of a llama-server path (`/tools`): the app resolves it against the page's own origin or the server it was told about. */
	llamaUrl(path: string): string;
	/** The headers every llama-server call carries (content-type, and the API key when there is one). The tool's own headers (`x-tool-cwd`, the conversation) are added on top. */
	llamaHeaders(): Record<string, string>;
}

export interface StorePorts {
	/** The fetch function every call uses. */
	fetch: typeof fetch;
	/** The chat store's address, no trailing slash. */
	storeUrl: string;
	/** The store's page token (the `x-margin-ui` header), fetched once and kept. */
	pageToken(signal?: AbortSignal): Promise<string>;
	/** Forget the token: the store was restarted and answered 403 to the old one. */
	resetToken(): void;
	/** Says in words what went wrong, for the model to read. Default: the error's own message. */
	describeError?(error: Error): string;
	/** The run log, when the client keeps one. */
	log?(event: string, conversationId: string | null, fields: Record<string, string | number | boolean>): void;
}

/** Both at once: what a tool that talks to llama-server and the store is given. */
export interface HttpPorts extends LlamaPorts, StorePorts {}

/** What only the page can do (a sandboxed frame, the side panel). Empty in a headless run. */
export interface PagePort {
	runJavascript?(code: string, timeoutMs: number, signal?: AbortSignal): Promise<ToolOutput>;
	board?: { show(chat: string): Promise<ToolOutput>; hide(chat: string): Promise<ToolOutput> };
}

/** What only the desktop app can do (its own browser window, computer control, signing a job). Empty in a headless run. */
export interface DesktopPort {
	browser?(action: string, request: JsonObject, signal?: AbortSignal): Promise<ToolOutput>;
	computer?(action: string, args: JsonObject): Promise<ToolOutput>;
	approveJob?(id: string): Promise<ToolOutput>;
}

/** The two optional ports. A port that is not given means the client cannot do that; its tools then refuse. */
export interface ClientPorts {
	page?: PagePort;
	desktop?: DesktopPort;
}

/** What one call knows: the chat, the folder it works in, how to stop it, and the ports of the client that runs it. */
export interface ToolContext extends ClientPorts {
	conversationId: string | null;
	/** The folder the chat was opened on (sent as `x-tool-cwd`), or null. */
	folder: string | null;
	signal?: AbortSignal;
}

export interface ToolExecutor {
	/** The tool's name, as the model calls it. */
	readonly name: string;
	/** The definition the model is offered. null: the server sends its own (llama-server's file tools, `GET /tools`). */
	readonly definition: OpenAIToolDefinition | null;
	readonly group: PolicyGroup;
	/** True when the tool needs `ctx.page`. */
	readonly needsPage: boolean;
	/** True when the tool needs `ctx.desktop`. */
	readonly needsDesktop: boolean;
	execute(args: JsonObject, ctx: ToolContext): Promise<ToolOutput>;
}
