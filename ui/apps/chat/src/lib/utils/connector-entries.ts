/**
 * The Connectors page (Settings > Connectors, route /connectors): what is listed, in what order, in what words. Pure: no store, no network.
 * A connector here is something the MODEL calls as tools: a Google account or an MCP server. Browser sign-ins are cookies, not tools, and
 * never appear (they have their own page). The chat store owns the health (GET /api/connectors/health, store/src/chatstore/connectors/health.py).
 */
import { type GoogleAccountRow, type GoogleClientInfo, matchesFilter, PERMISSIONS } from '#lib/utils/google-tool.ts';

/** The six states the store's health check gives, plus `not_connected`: a service the person has not connected anything to yet (made here, never by the store). */
export type HealthStatus = 'connected' | 'sign_in_expired' | 'not_responding' | 'needs_setup' | 'stopped' | 'failed' | 'not_connected';

export interface ConnectorHealth {
	id: string;
	status: HealthStatus;
	checkedAt: number;
	message: string;
}

export type ConnectorKind = 'board' | 'google' | 'mcp';

/** A connector is a SERVICE (Google, an MCP server). Google's accounts belong to the one Google service and are listed on its own page. */
export interface ConnectorEntry {
	/** `google` (the service) or `mcp:<server id>` */
	id: string;
	kind: ConnectorKind;
	title: string;
	/** the one grey line under the title */
	line: string;
	host: string;
	/** the store's tool source id (`google`, `mcp-<id>`) */
	sourceId: string;
	enabled: boolean;
	serverId?: string;
	/** Google: the connected accounts, in the order the store gave them (empty for a server) */
	accounts: GoogleAccountRow[];
	/** where it comes from, for the info column: Built in, or a tool server the person added */
	category: string;
}

export interface McpServerLike {
	id: string;
	name?: string;
	displayName?: string;
	url: string;
	enabled: boolean;
	headers?: string;
}

export const googleId = (email: string): string => `google:${email}`;
export const mcpId = (serverId: string): string => `mcp:${serverId}`;
export const GOOGLE_ID = 'google';
export const BOARD_ID = 'board';

/** The last part of a connector's own address. The id holds @ and :, so it is encoded. */
export const connectorSlug = (id: string): string => encodeURIComponent(id);

export function hostOf(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return url;
	}
}

export function serverTitle(server: McpServerLike): string {
	return [server.displayName, server.name].map((v) => v?.trim()).find((v): v is string => Boolean(v)) ?? hostOf(server.url);
}

interface EntryInput {
	accounts: GoogleAccountRow[];
	client: GoogleClientInfo | null;
	servers: McpServerLike[];
}

const permissionLabels = (accounts: GoogleAccountRow[]): string => {
	const all = PERMISSIONS.filter((p) => accounts.some((a) => a.scopes.includes(p.id))).map((p) => p.label);

	return all.length ? all.join(', ') : 'Gmail, Calendar';
};
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The one Google service (always listed, so the page is never empty), then the MCP servers in the order the store gave them. */
export function buildEntries({ accounts, client, servers }: EntryInput): ConnectorEntry[] {
	const out: ConnectorEntry[] = [
		{
			accounts,
			category: 'Built in',
			enabled: true,
			host: 'googleapis.com',
			id: GOOGLE_ID,
			kind: 'google',
			line: accounts.length ? `${permissionLabels(accounts)} · ${plural(accounts.length, 'account')}` : `${permissionLabels(accounts)} · ${client?.configured === false ? 'needs a client file first' : 'no account yet'}`,
			sourceId: 'google',
			title: 'Google'
		}
	];

	// the chat whiteboard's tools: built in, nothing to connect, its levels are set on its own page like any other
	out.push({ accounts: [], category: 'Built in', enabled: true, host: 'This Mac only', id: BOARD_ID, kind: 'board', line: 'Read, add to and clear a chat\'s whiteboard · 3 tools', sourceId: 'board', title: 'Whiteboard' });

	for (const s of servers) {
		out.push({ accounts: [], category: 'Tool server you added', enabled: s.enabled, host: hostOf(s.url), id: mcpId(s.id), kind: 'mcp', line: `MCP server · ${hostOf(s.url)}`, serverId: s.id, sourceId: `mcp-${s.id}`, title: serverTitle(s) });
	}

	return out;
}

export type KindFilter = 'all' | 'google' | 'mcp';

export function filterEntries(entries: ConnectorEntry[], query: string, kind: KindFilter): ConnectorEntry[] {
	return entries.filter((e) => (kind === 'all' || (kind === 'google' ? e.kind === 'google' : e.kind === 'mcp')) && matchesFilter(`${e.title} ${e.line}`, query));
}

const ATTENTION: ReadonlySet<HealthStatus> = new Set(['sign_in_expired', 'not_responding', 'needs_setup', 'failed']);

export const needsAttention = (status: HealthStatus | undefined): boolean => status !== undefined && ATTENTION.has(status);

/** From worst to best: what one line says when a service has several accounts and they are not all the same. */
const WORST_FIRST: readonly HealthStatus[] = ['failed', 'not_responding', 'sign_in_expired', 'needs_setup', 'connected', 'stopped', 'not_connected'];

/**
 * The health of a SERVICE. A server has its own. Google has one per account (`google:<email>`): the service shows the worst of them, or
 * "Not connected" while there is no account. `undefined` while no account has been checked yet.
 */
export function entryHealth(entry: ConnectorEntry, health: ConnectorHealth[]): ConnectorHealth | undefined {
	if (entry.kind === 'mcp') return health.find((h) => h.id === entry.id);

	// the whiteboard is part of the app: there is nothing to sign in to or to reach
	if (entry.kind === 'board') return { checkedAt: 0, id: entry.id, message: '', status: 'connected' };

	if (entry.accounts.length === 0) return { checkedAt: 0, id: entry.id, message: '', status: 'not_connected' };

	const found = entry.accounts.map((a) => health.find((h) => h.id === googleId(a.email))).filter((h): h is ConnectorHealth => h !== undefined);

	return [...found].sort((a, b) => WORST_FIRST.indexOf(a.status) - WORST_FIRST.indexOf(b.status))[0];
}

/** "Needs attention" (only what is not fine and was not turned off on purpose) and the rest, each in list order. */
export function groupEntries(entries: ConnectorEntry[], health: ConnectorHealth[]): { attention: ConnectorEntry[]; rest: ConnectorEntry[] } {
	const attention = (e: ConnectorEntry) => needsAttention(entryHealth(e, health)?.status);

	return { attention: entries.filter(attention), rest: entries.filter((e) => !attention(e)) };
}

/** A shape as well as a colour: the words and the shape are always shown together, so colour is never the only cue. */
export type StatusShape = 'filled-dot' | 'hollow-ring' | 'triangle' | 'ring-dot' | 'square' | 'pending';

export interface StatusView {
	text: string;
	tone: 'attention' | 'quiet' | 'good' | 'bad';
	shape: StatusShape;
	hint: string;
}

const VIEWS: Record<HealthStatus, StatusView> = {
	connected: { hint: 'The last check passed.', shape: 'filled-dot', text: 'Connected', tone: 'good' },
	failed: { hint: 'It answered in a way the app could not read.', shape: 'square', text: 'Failed', tone: 'bad' },
	needs_setup: { hint: 'Something it needs is missing. Set it up to use it.', shape: 'ring-dot', text: 'Needs setup', tone: 'attention' },
	not_connected: { hint: 'Nothing is connected to it yet. Connect an account to use it.', shape: 'hollow-ring', text: 'Not connected', tone: 'quiet' },
	not_responding: { hint: 'It did not answer in time. Try again in a moment.', shape: 'triangle', text: 'Server not responding', tone: 'attention' },
	sign_in_expired: { hint: 'The sign-in was refused. Sign in again to use it.', shape: 'triangle', text: 'Sign-in expired', tone: 'attention' },
	stopped: { hint: 'You turned this off, so the assistant does not use it.', shape: 'hollow-ring', text: 'Stopped on purpose', tone: 'quiet' }
};

/** `loaded`: the first health answer has come. Before it, "Checking..."; after it, an entry with no health is a server that only works in chat. */
export function statusView(health: ConnectorHealth | undefined, ctx: { loaded: boolean; failed?: boolean } = { loaded: true }): StatusView {
	if (health) return VIEWS[health.status];

	if (ctx.failed) return { hint: 'The check did not run. Try again.', shape: 'hollow-ring', text: 'Could not check', tone: 'quiet' };

	if (!ctx.loaded) return { hint: 'Checking if it works.', shape: 'pending', text: 'Checking...', tone: 'quiet' };

	return { hint: 'This server only works in chat, so it cannot be checked from here.', shape: 'hollow-ring', text: 'Works in chat only', tone: 'quiet' };
}

export type ConnectorAction = 'Connect' | 'Reconnect' | 'Try again' | 'Set up' | 'Turn on' | 'Details';

/** The one button a status asks for (null: nothing to do). */
export function actionFor(kind: ConnectorKind, status: HealthStatus | undefined): ConnectorAction | null {
	switch (status) {
		case 'not_connected':
			return 'Connect';
		case 'sign_in_expired':
			return 'Reconnect';
		case 'not_responding':
			return 'Try again';
		case 'needs_setup':
			return 'Set up';
		case 'stopped':
			return kind === 'mcp' ? 'Turn on' : null;
		case 'failed':
			return 'Details';
		default:
			return null;
	}
}

export interface ToolRow {
	name: string;
	title: string;
	description: string;
	/** `yes` (Margin's own code, reads only), `claimed` (the server says it only reads), `no` (can change things, or unknown) */
	readOnly: string;
}

export function toolGroups(tools: ToolRow[]): { reads: ToolRow[]; changes: ToolRow[]; summary: string } {
	const reads = tools.filter((t) => t.readOnly === 'yes' || t.readOnly === 'claimed');
	const changes = tools.filter((t) => !(t.readOnly === 'yes' || t.readOnly === 'claimed'));

	return { changes, reads, summary: `${reads.length} only read, ${changes.length} can change things` };
}

export interface SafetyLine {
	label: string;
	text: string;
}

export function safetyLines(input: { kind: ConnectorKind; host: string; privateData: boolean; hasSecret: boolean }): SafetyLine[] {
	return [
		{ label: 'Can send data to', text: input.host },
		{
			label: 'Privacy',
			text: input.privateData ? 'Private: what it brings back is not kept in your notebook or saved chats.' : 'Not private: what it brings back may be kept in your notebook.'
		},
		{
			label: 'Sign-in',
			text: input.kind === 'board' ? 'No sign-in. It only touches the whiteboard of the chat it is used in.' : input.kind === 'mcp' ? (input.hasSecret ? 'A key or token, saved in a file on this Mac.' : 'No sign-in.') : 'Sign in with Google. It reads. It can change cells of a Google Sheet only if you tick Sheets: edit, and only after you approve each change. It cannot send mail or delete anything.'
		}
	];
}

/** The right-hand info column of a service's page: only facts the app really has (who made it and where it comes from). */
export function infoLines(entry: Pick<ConnectorEntry, 'kind' | 'category' | 'host'>): SafetyLine[] {
	if (entry.kind === 'board')
		return [
			{ label: 'Developer', text: 'Margin (built into this app)' },
			{ label: 'Category', text: 'Whiteboard' }
		];

	return entry.kind === 'google'
		? [
				{ label: 'Developer', text: 'Margin (built into this app)' },
				{ label: 'Category', text: 'Mail, calendar and files' }
			]
		: [
				{ label: 'Address', text: entry.host },
				{ label: 'Category', text: entry.category }
			];
}

/** The status of one Google account, for its row on the service's page. */
export function accountHealth(email: string, health: ConnectorHealth[]): ConnectorHealth | undefined {
	return health.find((h) => h.id === googleId(email));
}
