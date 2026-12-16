import {
	accountHealth,
	actionFor,
	buildEntries,
	type ConnectorEntry,
	type ConnectorHealth,
	connectorSlug,
	entryHealth,
	filterEntries,
	googleId,
	groupEntries,
	infoLines,
	mcpId,
	safetyLines,
	statusView,
	toolGroups} from '#lib/utils/connector-entries.ts';
import { describe, expect, it } from 'vitest';

const account = (email: string, over: Partial<{ needsReconnect: boolean; scopes: string[] }> = {}) => ({ connectedAt: 1_800_000_000, email, needsReconnect: false, scopes: ['gmail', 'calendar'], ...over });
const server = (id: string, over: Partial<{ name: string; displayName: string; url: string; enabled: boolean; headers: string }> = {}) => ({ enabled: true, id, name: id, url: `https://${id}.example.com/mcp`, ...over });
const health = (id: string, status: ConnectorHealth['status']): ConnectorHealth => ({ checkedAt: 1, id, message: 'm', status });

describe('connector entries', () => {
	const client = { clientIdTail: 'abc', configured: true, projectId: 'p' };

	it('lists SERVICES: one Google row for all its accounts, the built-in Whiteboard, then one row per MCP server', () => {
		const entries = buildEntries({ accounts: [account('a@x.com'), account('b@x.com', { scopes: ['gmail', 'drive'] })], client, servers: [server('notes', { displayName: 'Notes server' })] });

		expect(entries.map((e) => [e.id, e.kind, e.title])).toEqual([
			['google', 'google', 'Google'],
			['board', 'board', 'Whiteboard'],
			['mcp:notes', 'mcp', 'Notes server']
		]);
		expect(entries[0].line).toBe('Gmail, Calendar, Drive · 2 accounts');
		expect(entries[0].accounts.map((a) => a.email)).toEqual(['a@x.com', 'b@x.com']);
		expect(entries[1].line).toBe("Read, add to and clear a chat's whiteboard · 3 tools");
		expect(entries[2].line).toBe('MCP server · notes.example.com');
	});

	it('says "1 account" for one and names the permissions it really has', () => {
		expect(buildEntries({ accounts: [account('a@x.com')], client, servers: [] })[0].line).toBe('Gmail, Calendar · 1 account');
	});

	it('always lists Google, even with no account and no client file, so the page is never empty', () => {
		const none = buildEntries({ accounts: [], client: { clientIdTail: '', configured: false, projectId: '' }, servers: [] });

		expect(none.map((e) => [e.id, e.kind, e.accounts.length])).toEqual([
			['google', 'google', 0],
			['board', 'board', 0]
		]);
		expect(none[0].line).toBe('Gmail, Calendar · needs a client file first');
		expect(buildEntries({ accounts: [], client, servers: [] })[0].line).toBe('Gmail, Calendar · no account yet');
		expect(buildEntries({ accounts: [], client: null, servers: [] })).toHaveLength(2);
	});

	it('names an MCP server by display name, then name, then host', () => {
		const [, , a, b, c] = buildEntries({ accounts: [], client: null, servers: [server('a', { displayName: 'Mine', name: 'theirs' }), server('b', { name: 'theirs' }), { enabled: true, id: 'c', url: 'https://c.example.com/x' }] });

		expect([a.title, b.title, c.title]).toEqual(['Mine', 'theirs', 'c.example.com']);
	});

	it('never lists a browser sign-in, whatever the servers say', () => {
		expect(buildEntries({ accounts: [], client: null, servers: [server('x')] }).every((e) => e.kind === 'google' || e.kind === 'board' || e.kind === 'mcp')).toBe(true);
	});

	it('makes a link that survives a server id with a colon', () => {
		expect(connectorSlug('google')).toBe('google');
		expect(connectorSlug(mcpId('notes'))).toBe('mcp%3Anotes');
		expect(googleId('a@x.com')).toBe('google:a@x.com');
	});
});

describe('the health of a service', () => {
	const two = buildEntries({ accounts: [account('a@x.com'), account('b@x.com')], client: null, servers: [server('notes')] });

	it('is "Not connected" for Google while there is no account', () => {
		const [google] = buildEntries({ accounts: [], client: null, servers: [] });

		expect(entryHealth(google, [])?.status).toBe('not_connected');
		expect(statusView(entryHealth(google, [])).text).toBe('Not connected');
		expect(actionFor('google', 'not_connected')).toBe('Connect');
	});

	it('is the worst of the accounts, so one expired sign-in shows on the service', () => {
		expect(entryHealth(two[0], [health('google:a@x.com', 'connected'), health('google:b@x.com', 'sign_in_expired')])?.status).toBe('sign_in_expired');
		expect(entryHealth(two[0], [health('google:a@x.com', 'connected'), health('google:b@x.com', 'connected')])?.status).toBe('connected');
		expect(entryHealth(two[0], [health('google:b@x.com', 'not_responding'), health('google:a@x.com', 'sign_in_expired')])?.status).toBe('not_responding');
	});

	it('is unknown until an account has been checked, and a server uses its own', () => {
		expect(entryHealth(two[0], [])).toBeUndefined();
		expect(entryHealth(two[2], [health('mcp:notes', 'failed')])?.status).toBe('failed');
	});

	it('reads one account by its address', () => {
		expect(accountHealth('b@x.com', [health('google:b@x.com', 'failed')])?.status).toBe('failed');
		expect(accountHealth('c@x.com', [])).toBeUndefined();
	});

	it('gives the info column only real facts', () => {
		expect(infoLines(two[0]).map((l) => l.label)).toEqual(['Developer', 'Category']);
		expect(infoLines(two[2])).toEqual([{ label: 'Address', text: 'notes.example.com' }, { label: 'Category', text: 'Tool server you added' }]);
	});
});

describe('the Whiteboard row', () => {
	const [, board] = buildEntries({ accounts: [], client: null, servers: [] });

	it('is always connected (it is part of the app), is not a Google or MCP row, and has its own words', () => {
		expect(entryHealth(board, [])?.status).toBe('connected');
		expect(actionFor(board.kind, 'connected')).toBeNull();
		expect(board.sourceId).toBe('board');
		expect(safetyLines({ hasSecret: false, host: board.host, kind: board.kind, privateData: true }).map((l) => l.text)).toEqual([
			'This Mac only',
			'Private: what it brings back is not kept in your notebook or saved chats.',
			'No sign-in. It only touches the whiteboard of the chat it is used in.'
		]);
		expect(infoLines(board)).toEqual([
			{ label: 'Developer', text: 'Margin (built into this app)' },
			{ label: 'Category', text: 'Whiteboard' }
		]);
	});

	it('shows under All and is found by name, but not under the Google or MCP filters', () => {
		const all = buildEntries({ accounts: [], client: null, servers: [server('notes')] });

		expect(filterEntries(all, 'whiteboard', 'all').map((e) => e.id)).toEqual(['board']);
		expect(filterEntries(all, '', 'google').map((e) => e.id)).toEqual(['google']);
		expect(filterEntries(all, '', 'mcp').map((e) => e.id)).toEqual(['mcp:notes']);
	});
});

describe('filter and groups', () => {
	const entries: ConnectorEntry[] = buildEntries({ accounts: [account('a@x.com'), account('b@x.com')], client: null, servers: [server('notes'), server('files', { enabled: false })] });

	it('filters by words and by kind', () => {
		expect(filterEntries(entries, 'notes', 'all').map((e) => e.id)).toEqual(['mcp:notes']);
		expect(filterEntries(entries, '', 'google').map((e) => e.id)).toEqual(['google']);
		expect(filterEntries(entries, '', 'mcp')).toHaveLength(2);
		expect(filterEntries(entries, 'zzz', 'all')).toEqual([]);
	});

	it('puts what needs a look first and only when something does', () => {
		const h = [health('google:a@x.com', 'connected'), health('google:b@x.com', 'sign_in_expired'), health('mcp:notes', 'connected'), health('mcp:files', 'stopped')];
		const g = groupEntries(entries, h);

		expect(g.attention.map((e) => e.id)).toEqual(['google']);
		expect(g.rest.map((e) => e.id)).toEqual(['board', 'mcp:notes', 'mcp:files']);
		expect(groupEntries(entries, []).attention).toEqual([]);
		expect(groupEntries(buildEntries({ accounts: [], client: null, servers: [] }), []).attention).toEqual([]); // Not connected is not "needs attention"
		expect(groupEntries(entries, [health('mcp:notes', 'stopped'), health('mcp:files', 'stopped')]).attention).toEqual([]);
	});
});

describe('status words, shape and action', () => {
	it('uses the plan words for all six statuses and for a service with nothing connected', () => {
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
		expect(actionFor('google', 'needs_setup')).toBe('Set up');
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

		expect(mcp[0]).toEqual({ label: 'Can send data to', text: 'notes.example.com' });
		expect(mcp.map((l) => l.label)).toEqual(['Can send data to', 'Privacy', 'Sign-in']);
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
