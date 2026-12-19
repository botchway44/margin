/**
 * toolsStore - Tool registry and enablement
 *
 * Owns the server tool listing (with working-directory resolution), built-in
 * browser tools, MCP tools and per-tool enablement, exposed as a unified
 * tool set for the LLM and the tools UI. Consumed by the agentic loop and
 * the chat flows.
 */

import { AGENTIC_ENABLED } from '#lib/constants/app.constants.ts';
import {
	buildBrowserInfoToolDefinition,
	buildGetDatetimeToolDefinition,
	buildReadMediaToolDefinition,
	buildSearchChatsToolDefinition,
	DISABLED_TOOL_CATEGORIES_LOCALSTORAGE_KEY,
	DISABLED_TOOL_KEYS_LOCALSTORAGE_KEY,
	HOME_TILDE,
	TOOL_GROUP_LABELS,
	TOOL_SERVER_LABELS
} from '#lib/constants/index.ts';
import {
	BuiltInTool,
	GlobSearchType,
	HealthCheckStatus,
	JsonSchemaType,
	ToolCallType,
	ToolSource
} from '#lib/enums/index.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import { STORE_URL } from '#lib/services/remote-db.ts';
import { ToolsService } from '#lib/services/tools.service.ts';
import { agenticMode } from '#lib/stores/agentic-mode.svelte.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
// direct imports between stores, not via the barrel, to avoid circular deps
import { mcpStore } from '#lib/stores/mcp/index.svelte.ts';
import { modelsStore } from '#lib/stores/models/index.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import type { OpenAIToolDefinition, ToolEntry, ToolGroup } from '#lib/types/index.ts';
import { appToolPart, CHANGE_TOOL_NAMES } from '#lib/utils/app-tool-part.ts';
import { hasBoard } from '#lib/utils/board/board-live.ts';
import { BOARD_SOURCE, buildBoardToolDefinitions, isBoardTool } from '#lib/utils/board/board-tools.ts';
import { omitBlocked } from '#lib/utils/connector-permissions.ts';
import { FrozenToolLists, sortByName } from '#lib/utils/frozen-tools.ts';
import { buildGoogleToolDefinitions, canEditSheets, GOOGLE_TOOLS } from '#lib/utils/google-tool.ts';
import {
	ApiError,
	buildBrowserToolDefinitions,
	buildComputerToolDefinitions,
	buildSandboxMachineToolDefinitions,
	buildSandboxToolDefinition,
	buildScheduleToolDefinitions,
	buildTaskToolDefinitions} from '#lib/utils/index.ts';
import { normalizeJsonSchema } from '#lib/utils/mcp-schema.ts';
import { buildNotebookToolDefinitions } from '#lib/utils/notebook-tool.ts';
import {
	buildCompactToolDefinition,
	buildOutputToolDefinitions
} from '#lib/utils/output-tool.ts';
import { buildWebToolDefinitions } from '#lib/utils/web-tool.ts';
import { browser } from '$app/env';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';

/** Stable selection identity for a tool, shared by the disabled set and the permission store */

class ToolsStore {
	private _chatsWithNewTools = new SvelteSet<string>();
	// default disabled tool categories, seeded into newly created conversations;
	// the per-conversation policy lives on the conversation row
	private _disabledToolCategories = $state(new SvelteSet<ToolSource>());
	private _disabledTools = $state(new SvelteSet<string>());
	private _error = $state<string | null>(null);
	private _googleAccounts = $state(0);
	private _googleEditAccounts = $state(0); // how many of them allowed "Sheets: edit" (the tool that changes cells is offered only then)
	private _loading = $state(false);
	private _serverHome = $state<string | null | undefined>(undefined);
	private _serverHomeRequest: Promise<string | null> | null = null;
	private _serverTools = $state<OpenAIToolDefinition[]>([]);
	private _toolsEndpointUnreachable = $state(false);
	// server tools that resolve their paths against the working directory,
	// as declared by the server in its `/tools` listing
	private cwdAwareTools = $state(new SvelteSet<string>());

	private readonly frozen = new FrozenToolLists();

	get allToolDefinitions(): OpenAIToolDefinition[] {
		return this.allTools.map((t) => t.definition);
	}

	/** Canonical flat list of tool entries with source metadata and stable keys, deduped by key */
	get allTools(): ToolEntry[] {
		if (!agenticMode.enabled) return [];

		const entries: ToolEntry[] = [];
		const seen = new SvelteSet<string>();
		const push = (entry: ToolEntry) => {
			if (seen.has(entry.key)) return;

			seen.add(entry.key);
			entries.push(entry);
		};

		for (const def of this._serverTools) {
			const name = def.function.name;

			push({
				definition: def,
				key: this.toolKey(ToolSource.SERVER, name),
				source: ToolSource.SERVER
			});
		}

		for (const def of this.browserTools) {
			const name = def.function.name;

			push({
				definition: def,
				key: this.toolKey(ToolSource.BROWSER, name),
				source: ToolSource.BROWSER
			});
		}

		for (const { definition, serverId, serverName } of this.mcpEntries()) {
			const name = definition.function.name;

			push({
				definition,
				key: this.toolKey(ToolSource.MCP, name, serverId),
				serverId,
				serverName,
				source: ToolSource.MCP
			});
		}

		for (const def of this.customTools) {
			const name = def.function.name;

			push({
				definition: def,
				key: this.toolKey(ToolSource.CUSTOM, name),
				source: ToolSource.CUSTOM
			});
		}

		return entries;
	}

	get browserTools(): OpenAIToolDefinition[] {
		const tools: OpenAIToolDefinition[] = [
			buildGetDatetimeToolDefinition(),
			// the rest of any long result (web page, email, file): always on, because a result's pointer is useless without it
			...buildOutputToolDefinitions(),
			// the model's own way to free window space when the context gauge shows it filling up (a flag on the run's compactor)
			buildCompactToolDefinition(),
			buildSandboxToolDefinition(!!settingsStore.config.symbolicMathEnabled),
			// disabled by default, see searchChatsDefaultDisabledMigration
			buildSearchChatsToolDefinition()
		];
		const readMedia = this.readMediaTool();

		if (readMedia) tools.push(readMedia);

		// the sandbox machine (needs Docker/OrbStack on the Mac; the tool says so when it is not running)
		if (settingsStore.config.sandboxMachine !== false) tools.push(...buildSandboxMachineToolDefinitions());

		// the whiteboard: always listed (so Connectors and a call find them); a chat is offered them only while it has a board (getEnabledToolsForLLM)
		tools.push(...buildBoardToolDefinitions());

		// the two browsers (headless in a container, visible in the desktop app); each says so when it cannot run
		if (settingsStore.config.browserTools !== false) tools.push(...buildBrowserToolDefinitions());

		// the task list: what the model is doing for the person, and what waits for their review
		if (settingsStore.config.taskTools !== false) tools.push(...buildTaskToolDefinitions());

		// read a page and search the web as text (no browser)
		if (settingsStore.config.webTools !== false) tools.push(...buildWebToolDefinitions());

		// the chat written down page by page: look back at what is no longer in the context window
		if (settingsStore.config.notebookTools !== false) tools.push(...buildNotebookToolDefinitions());

		// scheduled jobs: the model sets them up, the person approves them in Settings, the chat store runs them
		if (settingsStore.config.scheduleTools !== false) tools.push(...buildScheduleToolDefinitions());

		// Google mail, calendar, files, contacts and tasks (they read), and cells of a Sheet for an account that ticked "Sheets: edit" (the person approves each change in the desktop app's own window)
		// on by itself once an account is connected (the setting can switch it off)
		if (settingsStore.config.googleAccess !== false && this._googleAccounts > 0) tools.push(...buildGoogleToolDefinitions({ edit: this._googleEditAccounts > 0 }));

		// computer control: off until the person turns it on, and only in the desktop app (which asks before every risky step)
		if (settingsStore.config.computerControl === true && browser && window.desktop?.computer) tools.push(...buildComputerToolDefinitions());

		// provide browser's get_info tool if server doesn't provide one
		if (!this.hasServerTool(BuiltInTool.SERVER_GET_INFO)) {
			tools.push(buildBrowserInfoToolDefinition());
		}

		return tools;
	}

	get customTools(): OpenAIToolDefinition[] {
		const raw = settingsStore.config.customJson;

		if (!raw || typeof raw !== 'string') return [];

		try {
			const parsed = JSON.parse(raw);

			if (!Array.isArray(parsed)) return [];

			return parsed.filter(
				(t: unknown): t is OpenAIToolDefinition =>
					typeof t === 'object' &&
					t !== null &&
					'type' in t &&
					(t as OpenAIToolDefinition).type === 'function' &&
					'function' in t &&
					typeof (t as OpenAIToolDefinition).function?.name === 'string'
			);
		} catch {
			return [];
		}
	}

	get disabledToolCategories(): ReadonlySet<ToolSource> {
		return this._disabledToolCategories;
	}

	get disabledTools(): SvelteSet<string> {
		return this._disabledTools;
	}

	get error(): string | null {
		return this._error;
	}

	get isToolsEndpointUnreachable(): boolean {
		return this._toolsEndpointUnreachable;
	}

	get loading(): boolean {
		return this._loading;
	}

	get mcpTools(): OpenAIToolDefinition[] {
		return this.mcpEntries().map((e) => e.definition);
	}

	get serverHome(): string | null {
		return this._serverHome ?? null;
	}

	get serverTools(): OpenAIToolDefinition[] {
		return this._serverTools;
	}

	/** Tools grouped by category for tree display, derived from the canonical entries */
	get toolGroups(): ToolGroup[] {
		const groups: ToolGroup[] = [];
		const byKey = new SvelteMap<string, ToolGroup>();

		// a tool Blocked in Connectors is not listed here (the person manages it in Connectors); `allTools` still holds it, so a call to it is found and refused
		for (const entry of this.allTools.filter((e) => !this.isBlocked(e.definition.function.name))) {
			const part = entry.source === ToolSource.BROWSER ? appToolPart(entry.definition.function.name) : undefined;
			const groupKey =
				entry.source === ToolSource.MCP ? `mcp:${entry.serverId ?? ''}` : part ? `app:${part}` : entry.source;

			let group = byKey.get(groupKey);

			if (!group) {
				group = {
					key: groupKey,
					label: part ?? this.groupLabel(entry),
					part,
					serverId: entry.serverId,
					source: entry.source,
					tools: []
				};
				byKey.set(groupKey, group);
				groups.push(group);
			}

			group.tools.push(entry);
		}

		return groups;
	}

	/** Enable all tools belonging to a specific MCP server */
	enableAllToolsForServer(serverId: string): void {
		const connection = mcpStore.getConnections().get(serverId);

		if (!connection) return;

		// the server-scoped group key disables every tool regardless of per-tool keys
		this._disabledTools.delete(this.getMcpServerToolsKey(serverId));

		for (const tool of connection.tools) {
			this._disabledTools.delete(this.toolKey(ToolSource.MCP, tool.name, serverId));
		}

		this.persistDisabledTools();
	}

	async fetchServerTools(): Promise<void> {
		if (!AGENTIC_ENABLED || this._loading) return;

		this._loading = true;
		this._error = null;
		this._toolsEndpointUnreachable = false;

		try {
			const toolInfos = await ToolsService.list();

			this._serverTools = toolInfos.map((info) => info.definition);
			agenticMode.serverHasTools = toolInfos.length > 0;
			this.cwdAwareTools = new SvelteSet(
				toolInfos.filter((info) => info.uses_cwd).map((info) => info.tool)
			);
		} catch (err) {
			this._error = err instanceof Error ? err.message : String(err);

			// 403 from /tools means the server was started without --tools
			if (err instanceof ApiError && err.status === 403) {
				this._toolsEndpointUnreachable = true;
				console.info('[ToolsStore] Server tools are disabled on the server');
			} else {
				console.error('[ToolsStore] Failed to fetch server tools:', err);
			}
		} finally {
			this._loading = false;
			agenticMode.serverToolsKnown = true;
		}
	}

	/** Connector-dependent text for a chat, kept as long as its frozen tool list (see FrozenToolLists.notes). */
	frozenNotes(conversationId: string | undefined, build: () => string[], keep = true): string[] {
		return conversationId ? this.frozen.notes(conversationId, build, keep) : build();
	}

	/**
	 * Enabled tool definitions for sending to the LLM. Callers pass an
	 * explicit policy (the active conversation's, resolved with global
	 * defaults when absent); without arguments the store defaults apply.
	 * MCP tool schemas are normalized here so the wire payload is consistent
	 * across all four sources (server, browser/sandbox, MCP, custom JSON).
	 * The API identifies tools by name, so a name is sent at most once.
	 */
	getEnabledToolsForLLM(
		disabledTools: ReadonlySet<string> = this._disabledTools,
		disabledCategories: ReadonlySet<ToolSource> = this._disabledToolCategories,
		conversationId?: string
	): OpenAIToolDefinition[] {
		const enabledNames = new SvelteSet<string>();

		for (const entry of this.allTools) {
			if (this.isEntryEnabled(entry, disabledTools, disabledCategories)) {
				enabledNames.add(entry.definition.function.name);
			}
		}

		const result: OpenAIToolDefinition[] = [];
		const seen = new SvelteSet<string>();
		const take = (def: OpenAIToolDefinition) => {
			const name = def.function.name;

			if (!enabledNames.has(name) || seen.has(name)) return;

			// a chat with no board is not offered the board's tools (they would cost tokens and have nothing to act on)
			if (isBoardTool(name) && !(conversationId && (name === 'board_show' || hasBoard(conversationId)))) return; // board_show is how a chat gets its first board open

			seen.add(name);
			result.push(def);
		};

		// each source ordered by name: the same tools always render in the same order (see frozen-tools.ts)
		for (const def of sortByName(this._serverTools)) take(def);
		for (const def of sortByName(this.browserTools)) take(def);
		// mcpEntries() over mcpStore directly so wire shape stays normalized and aligned with the tools UI.
		for (const entry of this.mcpEntries().sort((a, b) => (a.definition.function.name < b.definition.function.name ? -1 : 1))) take(entry.definition);
		for (const def of sortByName(this.customTools)) take(def);

		// a tool Blocked in Connectors is never offered: it costs no tokens and adds no text. A chat that already froze its list keeps it (the call is refused instead)
		const offered = omitBlocked(result, (name) => this.isBlocked(name));

		if (!conversationId) return offered;

		const { newToolsReady, tools } = this.frozen.resolve(conversationId, this.toolSettingsSignature(disabledTools, disabledCategories, hasBoard(conversationId)), offered);

		if (newToolsReady) this._chatsWithNewTools.add(conversationId);
		else this._chatsWithNewTools.delete(conversationId);

		return tools;
	}

	/** Server-scoped tool key: disabling it disables all of that server's tools. */
	getMcpServerToolsKey(serverId: string): string {
		return `mcp:${serverId}`;
	}

	/** Permission key for a tool name, identical to the selection key */
	getPermissionKey(toolName: string): string | null {
		return this.findEntryByName(toolName)?.key ?? null;
	}

	/** Get the display label for the server that owns a given tool */
	getToolServerLabel(toolName: string): string {
		const entry = this.findEntryByName(toolName);

		if (!entry) return '';

		if (entry.serverName) return mcpStore.getServerDisplayName(entry.serverName);

		if (entry.source === ToolSource.SERVER) return TOOL_SERVER_LABELS[ToolSource.SERVER];

		if (entry.source === ToolSource.CUSTOM) return TOOL_SERVER_LABELS[ToolSource.CUSTOM];

		if (entry.source === ToolSource.BROWSER) return TOOL_SERVER_LABELS[ToolSource.BROWSER];

		return '';
	}

	/** Determine the source of a tool by its name */
	getToolSource(toolName: string): ToolSource | null {
		return this.findEntryByName(toolName)?.source ?? null;
	}

	/**
	 * Check if a working directory is worth setting: at least one server tool
	 * that reads it is both served and left enabled by the given policy
	 * (defaults to the global defaults).
	 */
	hasEnabledCwdTools(
		disabledTools: ReadonlySet<string> = this._disabledTools,
		disabledCategories: ReadonlySet<ToolSource> = this._disabledToolCategories
	): boolean {
		if (disabledCategories.has(ToolSource.SERVER)) return false;

		return this._serverTools.some((def) => {
			const name = def.function.name;

			return (
				this.cwdAwareTools.has(name) && !disabledTools.has(this.toolKey(ToolSource.SERVER, name))
			);
		});
	}

	/** True when tools (a connector, an MCP server) arrived after this chat's tool list was frozen. */
	hasNewToolsReady(conversationId: string): boolean {
		return this._chatsWithNewTools.has(conversationId);
	}

	hasServerTool(name: BuiltInTool): boolean {
		return this._serverTools.some((def) => def.function.name === name);
	}

	/**
	 * Load persisted disabled tools and fetch the builtin tool list.
	 * Called by initStores() after migrations have run.
	 */
	initialize(): void {
		// browser-only init: skip on SSR to avoid localStorage/fetch side effects
		if (!browser) return;

		try {
			const stored = appStorage.getItem(DISABLED_TOOL_KEYS_LOCALSTORAGE_KEY);

			if (stored) {
				const parsed = JSON.parse(stored);

				if (Array.isArray(parsed)) {
					for (const key of parsed) {
						if (typeof key === 'string') this._disabledTools.add(key);
					}
				}
			}
		} catch (err) {
			console.error('[ToolsStore] Failed to load disabled tools from the settings file:', err);
		}

		try {
			const stored = appStorage.getItem(DISABLED_TOOL_CATEGORIES_LOCALSTORAGE_KEY);

			if (stored) {
				const parsed = JSON.parse(stored);

				if (Array.isArray(parsed)) {
					for (const key of parsed) {
						if (Object.values(ToolSource).includes(key)) {
							this._disabledToolCategories.add(key as ToolSource);
						}
					}
				}
			}
		} catch (err) {
			console.error('[ToolsStore] Failed to load disabled tool categories from the settings file:', err);
		}

		this.fetchServerTools();
		void this.refreshGoogleAccounts();
		void connectorsStore.refresh();
		void connectorPermissions.refresh();
	}

	/** True when the settings the page holds say this tool is Blocked (what a new chat leaves out). The call itself is checked again, fresh, when it runs. */
	isBlocked(toolName: string): boolean {
		const target = this.permissionTarget(toolName);

		return target !== null && connectorPermissions.settingHeld(target.source, target.tool, target.unknown) === 'blocked';
	}

	isCategoryEnabled(source: ToolSource): boolean {
		return !this._disabledToolCategories.has(source);
	}

	isEntryEnabled(
		entry: ToolEntry,
		disabledTools: ReadonlySet<string>,
		disabledCategories: ReadonlySet<ToolSource>
	): boolean {
		if (disabledCategories.has(entry.source)) return false;

		if (disabledTools.has(entry.key)) return false;

		if (entry.source === ToolSource.MCP && entry.serverId) {
			return !disabledTools.has(this.getMcpServerToolsKey(entry.serverId));
		}

		return true;
	}

	isToolEnabled(key: string): boolean {
		return !this._disabledTools.has(key);
	}

	/** The tool list this chat sends: its frozen list, or what would be offered today before its first request. Looks only; freezes nothing. */
	listedFor(conversationId?: string): OpenAIToolDefinition[] {
		return (conversationId ? this.frozen.peek(conversationId) : null) ?? this.getEnabledToolsForLLM();
	}

	/** The tool names this chat offers: its frozen list, or today's built-in tools before its first request. */
	offeredNames(conversationId?: string): ReadonlySet<string> {
		return (conversationId ? this.frozen.offeredNames(conversationId) : null) ?? new Set(this.browserTools.map((t) => t.function.name));
	}

	/**
	 * Which connector a tool belongs to, for the Connectors settings (a tool of an MCP server, or a Google tool), or null for every other tool.
	 * `source` is the store's tool source id (`mcp-<server id>`, `google`); `unknown` is the class to assume for a tool the store has not listed.
	 */
	permissionTarget(toolName: string): { source: string; tool: string; unknown: 'reads' | 'changes' } | null {
		const entry = this.findEntryByName(toolName);

		if (!entry) return null;

		if (isBoardTool(toolName)) return { source: BOARD_SOURCE, tool: toolName, unknown: toolName === 'board_read' || toolName === 'board_show' || toolName === 'board_hide' ? 'reads' : 'changes' };

		if (entry.source === ToolSource.MCP && entry.serverId) return { source: `mcp-${entry.serverId}`, tool: toolName, unknown: 'changes' };

		if (entry.source === ToolSource.BROWSER && (GOOGLE_TOOLS as readonly string[]).includes(toolName)) return { source: 'google', tool: toolName, unknown: CHANGE_TOOL_NAMES.includes(toolName) ? 'changes' : 'reads' };

		return null;
	}

	/** How many Google accounts are connected (their tools are offered to the model when there is at least one). */
	async refreshGoogleAccounts(): Promise<void> {
		try {
			const response = await fetch(`${STORE_URL}/api/google/accounts`, { signal: AbortSignal.timeout(3000) });
			const data: { accounts?: { scopes?: string[] }[] } = await response.json();

			this._googleAccounts = Array.isArray(data.accounts) ? data.accounts.length : 0;
			this._googleEditAccounts = Array.isArray(data.accounts) ? data.accounts.filter((a) => canEditSheets({ scopes: a.scopes ?? [] })).length : 0;
			void connectorsStore.refresh(); // the model's context line about connected sources is built from this list
		} catch {
			// the store is not reachable: keep what we knew
		}
	}

	/**
	 * Absolute home directory on the server, resolved once per session via
	 * file_glob_search's `base` field (the server expands `~`). Anchors the
	 * directory picker's search scope and the `~` abbreviation of cwd
	 * displays. Returns null when tools are unavailable.
	 */
	resolveServerHome(): Promise<string | null> {
		if (this._serverHome !== undefined) return Promise.resolve(this._serverHome);

		// a plain chat never calls the server's tools
		if (!agenticMode.enabled) return Promise.resolve(null);

		// callers at the same time (a send, the pickers) share one request
		this._serverHomeRequest ??= this.requestServerHome().finally(() => {
			this._serverHomeRequest = null;
		});

		return this._serverHomeRequest;
	}

	setCategoryEnabled(source: ToolSource, enabled: boolean): void {
		if (enabled) {
			this._disabledToolCategories.delete(source);
		} else {
			this._disabledToolCategories.add(source);
		}

		this.persistDisabledToolCategories();
	}

	setToolEnabled(key: string, enabled: boolean): void {
		if (enabled) {
			this._disabledTools.delete(key);
		} else {
			this._disabledTools.add(key);
		}

		this.persistDisabledTools();
	}

	toggleCategory(source: ToolSource): void {
		this.setCategoryEnabled(source, !this.isCategoryEnabled(source));
	}

	toggleTool(key: string): void {
		this.setToolEnabled(key, !this.isToolEnabled(key));
	}

	/** First canonical entry matching a tool name, runtime tool calls resolve by name */
	private findEntryByName(toolName: string): ToolEntry | null {
		for (const entry of this.allTools) {
			if (entry.definition.function.name === toolName) return entry;
		}

		return null;
	}

	/** Get MCP tools from health check data, used when live connections aren't established yet */
	private getMcpToolsFromHealthChecks(): {
		serverId: string;
		serverName: string;
		tools: { name: string; description?: string }[];
	}[] {
		const result: ReturnType<ToolsStore['getMcpToolsFromHealthChecks']> = [];

		for (const server of mcpStore.getServers()) {
			if (!server.enabled) continue;

			const health = mcpStore.getHealthCheckState(server.id);

			if (health.status === HealthCheckStatus.SUCCESS && health.tools.length > 0) {
				result.push({
					serverId: server.id,
					serverName: mcpStore.getServerLabel(server),
					tools: health.tools
				});
			}
		}

		return result;
	}

	private groupLabel(entry: ToolEntry): string {
		switch (entry.source) {
			case ToolSource.MCP:
				return entry.serverName ?? '';
			case ToolSource.CUSTOM:
				return TOOL_GROUP_LABELS[ToolSource.CUSTOM];
			case ToolSource.BROWSER:
				return TOOL_GROUP_LABELS[ToolSource.BROWSER];
			default:
				return TOOL_GROUP_LABELS[ToolSource.SERVER];
		}
	}

	private mcpDefinition(
		name: string,
		description: string | undefined,
		schema?: Record<string, unknown>
	): OpenAIToolDefinition {
		return {
			function: {
				description,
				name,
				parameters: schema ?? { properties: {}, required: [], type: JsonSchemaType.OBJECT }
			},
			type: ToolCallType.FUNCTION
		};
	}

	/** Normalize MCP tools from live connections when available, fall back to health check data */
	private mcpEntries(): {
		serverId: string;
		serverName: string;
		definition: OpenAIToolDefinition;
	}[] {
		const out: { serverId: string; serverName: string; definition: OpenAIToolDefinition }[] = [];
		const connections = mcpStore.getConnections();

		if (connections.size > 0) {
			for (const [serverId, connection] of connections) {
				const serverName = mcpStore.getServerDisplayName(serverId);

				for (const tool of connection.tools) {
					const rawSchema = (tool.inputSchema as Record<string, unknown>) ?? {
						properties: {},
						required: [],
						type: JsonSchemaType.OBJECT
					};

					out.push({
						definition: {
							function: {
								description: tool.description,
								name: tool.name,
								parameters: normalizeJsonSchema(rawSchema)
							},
							type: ToolCallType.FUNCTION
						},
						serverId,
						serverName
					});
				}
			}
		} else {
			for (const { serverId, serverName, tools } of this.getMcpToolsFromHealthChecks()) {
				for (const tool of tools) {
					out.push({
						definition: this.mcpDefinition(tool.name, tool.description),
						serverId,
						serverName
					});
				}
			}
		}

		return out;
	}

	private persistDisabledToolCategories(): void {
		try {
			appStorage.setItem(
				DISABLED_TOOL_CATEGORIES_LOCALSTORAGE_KEY,
				JSON.stringify([...this._disabledToolCategories])
			);
		} catch {
			// ignore storage errors
		}
	}

	private persistDisabledTools(): void {
		try {
			appStorage.setItem(
				DISABLED_TOOL_KEYS_LOCALSTORAGE_KEY,
				JSON.stringify([...this._disabledTools])
			);
		} catch {
			// ignore storage errors
		}
	}

	/**
	 * `read_media` runs in the browser on top of the server's `read_file`, so it
	 * exists only when that tool is served and the active model can perceive the
	 * bytes. The server cannot make this call - it does not know which model the
	 * conversation uses.
	 */
	private readMediaTool(): OpenAIToolDefinition | null {
		if (!this.hasServerTool(BuiltInTool.SERVER_READ_FILE)) return null;

		const model = modelsStore.selectedModelName ?? modelsStore.models[0]?.model ?? '';

		if (!model) return null;

		const vision = modelsStore.props.modelSupportsVision(model);
		const audio = modelsStore.props.modelSupportsAudio(model);

		if (!vision && !audio) return null;

		return buildReadMediaToolDefinition(vision, audio);
	}

	private async requestServerHome(): Promise<string | null> {
		try {
			const res = await ToolsService.executeToolRaw(BuiltInTool.SERVER_FILE_GLOB_SEARCH, {
				limit: 1,
				max_depth: 1,
				path: HOME_TILDE,
				type: GlobSearchType.DIR
			});

			this._serverHome = typeof res.base === 'string' ? res.base : null;
		} catch {
			// searches still work via a literal `~`, only `~` abbreviation degrades. Left
			// unresolved, so the next caller asks again instead of keeping the failure
			return null;
		}

		return this._serverHome;
	}

	private toolKey(source: ToolSource, name: string, serverId?: string): string {
		switch (source) {
			case ToolSource.MCP:
				// with a serverId this is a per-tool key; without one it hits the
				// server group key shape, which no MCP entry ever does
				return serverId ? `mcp-${serverId}:${name}` : this.getMcpServerToolsKey(name);
			case ToolSource.CUSTOM:
				return `custom:${name}`;
			case ToolSource.BROWSER:
				return `browser:${name}`;
			default:
				return `server:${name}`;
		}
	}

	/** Everything the person can change about which tools exist; a change here is what re-freezes a chat's list. */
	private toolSettingsSignature(disabledTools: ReadonlySet<string>, disabledCategories: ReadonlySet<ToolSource>, board = false): string {
		const c = settingsStore.config;

		return JSON.stringify([
			[...disabledTools].sort(),
			[...disabledCategories].sort(),
			[c.symbolicMathEnabled, c.sandboxMachine, c.browserTools, c.taskTools, c.webTools, c.notebookTools, c.scheduleTools, c.googleAccess, c.computerControl, c.customJson],
			board // a chat that gets a board takes the list again once: the board's tools join it
		]);
	}
}

export const toolsStore = new ToolsStore();
