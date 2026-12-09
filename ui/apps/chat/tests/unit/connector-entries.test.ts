import { describe, expect, it } from 'vitest';
import {
	actionFor,
	buildEntries,
	connectorSlug,
	filterEntries,
	googleId,
	groupEntries,
	mcpId,
	safetyLines,
	statusView,
	toolGroups,
	type ConnectorEntry,
	type ConnectorHealth
} from '#lib/utils/connector-entries.ts';

const account = (email: string, over: Partial<{ needsReconnect: boolean; scopes: string[] }> = {}) => ({ connectedAt: 1_800_000_000, email, needsReconnect: false, scopes: ['gmail', 'calendar'], ...over });
const server = (id: string, over: Partial<{ name: string; displayName: string; url: string; enabled: boolean; headers: string }> = {}) => ({ enabled: true, id, name: id, url: `https://${id}.example.com/mcp`, ...over });
const health = (id: string, status: ConnectorHealth['status']): ConnectorHealth => ({ checkedAt: 1, id, message: 'm', status });

describe('connector entries', () => {
	it('makes one entry per Google account and per MCP server, with plain lines', () => {
		const entries = buildEntries({ accounts: [account('a@x.com')], client: { clientIdTail: 'abc', configured: true, projectId: 'p' }, servers: [server('notes', { displayName: 'Notes server' })] });

		expect(entries.map((e) => [e.id, e.kind, e.title])).toEqual([
			['google:a@x.com', 'google', 'a@x.com'],
			['mcp:notes', 'mcp', 'Notes server']
		]);
		expect(entries[0].line).toBe('Google · Gmail, Calendar · read-only');
		expect(entries[1].line).toBe('MCP server · notes.example.com');
	});

	it('names an MCP server by display name, then name, then host', () => {
		const [a, b, c] = buildEntries({ accounts: [], client: null, servers: [server('a', { displayName: 'Mine', name: 'theirs' }), server('b', { name: 'theirs' }), { enabled: true, id: 'c', url: 'https://c.example.com/x' }] });

		expect([a.title, b.title, c.title]).toEqual(['Mine', 'theirs', 'c.example.com']);
	});

	it('shows one Google setup entry while there is no client file and no account, and none once a file exists', () => {
		const none = buildEntries({ accounts: [], client: { clientIdTail: '', configured: false, projectId: '' }, servers: [] });

		expect(none.map((e) => [e.id, e.kind])).toEqual([['google', 'google-setup']]);
		expect(buildEntries({ accounts: [], client: { clientIdTail: 'a', configured: true, projectId: 'p' }, servers: [] })).toEqual([]);
		expect(buildEntries({ accounts: [account('a@x.com')], client: { clientIdTail: '', configured: false, projectId: '' }, servers: [] }).map((e) => e.kind)).toEqual(['google']);
	});

	it('never lists a browser sign-in, whatever the servers say', () => {
		const entries = buildEntries({ accounts: [], client: null, servers: [server('x')] });

		expect(entries.every((e) => e.kind === 'mcp')).toBe(true);
	});

	it('makes a link that survives an address with @ and :', () => {
		expect(connectorSlug(googleId('a@x.com'))).toBe('google%3Aa%40x.com');
		expect(mcpId('notes')).toBe('mcp:notes');
	});
});

describe('filter and groups', () => {
	const entries: ConnectorEntry[] = buildEntries({ accounts: [account('a@x.com')], client: null, servers: [server('notes'), server('files', { enabled: false })] });

	it('filters by words and by kind', () => {
		expect(filterEntries(entries, 'notes', 'all').map((e) => e.id)).toEqual(['mcp:notes']);
		expect(filterEntries(entries, '', 'google').map((e) => e.id)).toEqual(['google:a@x.com']);
		expect(filterEntries(entries, '', 'mcp')).toHaveLength(2);
		expect(filterEntries(entries, 'zzz', 'all')).toEqual([]);
	});

	it('puts what needs a look first and only when something does', () => {
		const h = [health('google:a@x.com', 'sign_in_expired'), health('mcp:notes', 'connected'), health('mcp:files', 'stopped')];
		const g = groupEntries(entries, h);

		expect(g.attention.map((e) => e.id)).toEqual(['google:a@x.com']);
		expect(g.rest.map((e) => e.id)).toEqual(['mcp:notes', 'mcp:files']);
		expect(groupEntries(entries, []).attention).toEqual([]);
		expect(groupEntries(entries, [health('mcp:notes', 'stopped'), health('mcp:files', 'stopped')]).attention).toEqual([]);
	});
});

describe('status words, shape and action', () => {
	it('uses the plan words for all six statuses', () => {
		const words = (['connected', 'sign_in_expired', 'not_responding', 'needs_setup', 'stopped', 'failed'] as const).map((s) => statusView(health('x', s)).text);

		expect(words).toEqual(['Connected', 'Sign-in expired', 'Server not responding', 'Needs setup', 'Stopped on purpose', 'Failed']);
	});

	it('gives every status a shape as well as a colour (an icon or a dot), and a hint', () => {
		for (const s of ['connected', 'sign_in_expired', 'not_responding', 'needs_setup', 'stopped', 'failed'] as const) {
			const v = statusView(health('x', s));

			expect(v.shape).toBeTruthy();
			expect(v.hint.length).toBeGreaterThan(10);
		}
	});

	it('says Checking until the first answer, and Works in chat only for a server that cannot be checked', () => {
		expect(statusView(undefined, { loaded: false }).text).toBe('Checking...');
		expect(statusView(undefined, { loaded: true }).text).toBe('Works in chat only');
	});

	it('says Could not check when the health check itself failed', () => {
		expect(statusView(undefined, { failed: true, loaded: false }).text).toBe('Could not check');
	});

	it('picks the one right action per status and kind', () => {
		expect(actionFor('google', 'sign_in_expired')).toBe('Reconnect');
		expect(actionFor('mcp', 'sign_in_expired')).toBe('Reconnect');
		expect(actionFor('mcp', 'not_responding')).toBe('Try again');
		expect(actionFor('google-setup', 'needs_setup')).toBe('Set up');
		expect(actionFor('mcp', 'stopped')).toBe('Turn on');
		expect(actionFor('mcp', 'failed')).toBe('Details');
		expect(actionFor('mcp', 'connected')).toBeNull();
		expect(actionFor('mcp', undefined)).toBeNull();
	});
});

describe('tools and safety', () => {
	const tools = [
		{ description: 'd', name: 'a', readOnly: 'yes', title: 'A' },
		{ description: 'd', name: 'b', readOnly: 'claimed', title: 'B' },
		{ description: 'd', name: 'c', readOnly: 'no', title: 'C' }
	];

	it('splits tools into read-only and can-change, with counts', () => {
		const g = toolGroups(tools);

		expect(g.reads.map((t) => t.name)).toEqual(['a', 'b']);
		expect(g.changes.map((t) => t.name)).toEqual(['c']);
		expect(g.summary).toBe('2 only read, 1 can change things');
	});

	it('says the plain safety facts', () => {
		const mcp = safetyLines({ hasSecret: true, host: 'notes.example.com', kind: 'mcp', privateData: true });

		expect(mcp[0]).toEqual({ label: 'Sends data to', text: 'notes.example.com' });
		expect(mcp.map((l) => l.label)).toEqual(['Sends data to', 'Privacy', 'Sign-in']);
		expect(mcp[1].text).toMatch(/not kept in your notebook or saved chats/);
		expect(mcp[2].text).toMatch(/key or token/i);
		expect(safetyLines({ hasSecret: false, host: 'a.example.com', kind: 'mcp', privateData: false })[1].text).toMatch(/may be kept/);
		expect(safetyLines({ hasSecret: false, host: 'googleapis.com', kind: 'google', privateData: true })[2].text).toMatch(/Sign in with Google/);
	});
});

describe('reading the store replies', () => {
	it('keeps good health rows and drops the rest', async () => {
		const { parseHealth } = await import('#lib/utils/connector-parse.ts');

		expect(parseHealth([{ checkedAt: 5, id: 'mcp:a', message: 'ok', status: 'connected' }, { id: 'x', status: 'weird' }, null, { status: 'failed' }])).toEqual([{ checkedAt: 5, id: 'mcp:a', message: 'ok', status: 'connected' }]);
		expect(parseHealth('nope')).toEqual([]);
	});

	it('treats a source as private unless it says otherwise, and a tool with no hint as able to change things', async () => {
		const { parseSources, parseTools } = await import('#lib/utils/connector-parse.ts');

		expect(parseSources([{ id: 'a' }, { id: 'b', privateData: false }]).map((s) => s.privateData)).toEqual([true, false]);
		expect(parseTools([{ name: 't' }])[0].readOnly).toBe('no');
	});
});
