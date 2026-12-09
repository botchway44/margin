/**
 * The Connectors page (Settings > Connectors, route /connectors): what is listed, in what order, in what words. Pure: no store, no network.
 * A connector here is something the MODEL calls as tools: a Google account or an MCP server. Browser sign-ins are cookies, not tools, and
 * never appear (they have their own page). The chat store owns the health (GET /api/connectors/health, store/src/chatstore/connectors/health.py).
 */
import { accountLine, type GoogleAccountRow, type GoogleClientInfo, matchesFilter } from '#lib/utils/google-tool.ts';

export type HealthStatus = 'connected' | 'sign_in_expired' | 'not_responding' | 'needs_setup' | 'stopped' | 'failed';

export interface ConnectorHealth {
	id: string;
	status: HealthStatus;
	checkedAt: number;
	message: string;
}

export type ConnectorKind = 'google' | 'google-setup' | 'mcp';

export interface ConnectorEntry {
	/** `google:<email>`, `google` (the setup entry) or `mcp:<server id>` */
	id: string;
	kind: ConnectorKind;
	title: string;
	/** the one grey line under the title */
	line: string;
	host: string;
	/** the store's tool source id (`google`, `mcp-<id>`) */
	sourceId: string;
	enabled: boolean;
	email?: string;
	serverId?: string;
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
export const GOOGLE_SETUP_ID = 'google';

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

/** Google accounts first, then MCP servers, each in the order the store gave them. */
export function buildEntries({ accounts, client, servers }: EntryInput): ConnectorEntry[] {
	const out: ConnectorEntry[] = accounts.map((a) => ({
		email: a.email,
		enabled: true,
		host: 'googleapis.com',
		id: googleId(a.email),
		kind: 'google',
		line: accountLine({ ...a, needsReconnect: false }).replace(/ · connected .*$/, ''),
		sourceId: 'google',
		title: a.email
	}));

	if (client !== null && !client.configured && accounts.length === 0) {
		out.push({ enabled: true, host: 'googleapis.com', id: GOOGLE_SETUP_ID, kind: 'google-setup', line: 'Google · not set up yet', sourceId: 'google', title: 'Google' });
	}

	for (const s of servers) {
		out.push({ enabled: s.enabled, host: hostOf(s.url), id: mcpId(s.id), kind: 'mcp', line: `MCP server · ${hostOf(s.url)}`, serverId: s.id, sourceId: `mcp-${s.id}`, title: serverTitle(s) });
	}

	return out;
}

export type KindFilter = 'all' | 'google' | 'mcp';

export function filterEntries(entries: ConnectorEntry[], query: string, kind: KindFilter): ConnectorEntry[] {
	return entries.filter((e) => (kind === 'all' || (kind === 'google' ? e.kind !== 'mcp' : e.kind === 'mcp')) && matchesFilter(`${e.title} ${e.line}`, query));
}

const ATTENTION: ReadonlySet<HealthStatus> = new Set(['sign_in_expired', 'not_responding', 'needs_setup', 'failed']);

export const needsAttention = (status: HealthStatus | undefined): boolean => status !== undefined && ATTENTION.has(status);

/** "Needs attention" (only what is not fine and was not turned off on purpose) and the rest, each in list order. */
export function groupEntries(entries: ConnectorEntry[], health: ConnectorHealth[]): { attention: ConnectorEntry[]; rest: ConnectorEntry[] } {
	const status = new Map(health.map((h) => [h.id, h.status]));

	return {
		attention: entries.filter((e) => needsAttention(status.get(e.id))),
		rest: entries.filter((e) => !needsAttention(status.get(e.id)))
	};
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

export type ConnectorAction = 'Reconnect' | 'Try again' | 'Set up' | 'Turn on' | 'Details';

/** The one button a status asks for (null: nothing to do). */
export function actionFor(kind: ConnectorKind, status: HealthStatus | undefined): ConnectorAction | null {
	switch (status) {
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
		{ label: 'Sends data to', text: input.host },
		{
			label: 'Privacy',
			text: input.privateData ? 'Private: what it brings back is not kept in your notebook or saved chats.' : 'Not private: what it brings back may be kept in your notebook.'
		},
		{
			label: 'Sign-in',
			text: input.kind === 'mcp' ? (input.hasSecret ? 'A key or token, saved in a file on this Mac.' : 'No sign-in.') : 'Sign in with Google. Read-only: it cannot send, change or delete anything.'
		}
	];
}
