import { approveChange, denyChange, getChange, undoChange } from '#lib/services/changes.service.ts';
import { executeGoogleTool } from '#lib/services/google.service.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface Seen {
	url: string;
	method: string;
	body: Record<string, unknown> | null;
	token: string | null;
}

const RECORD = {
	account: 'ana@example.com',
	cells: [{ a1: 'C296', after: 'Closed', before: 'Interviewing', beforeShown: 'Interviewing' }],
	id: 'c-0123456789ab',
	kind: 'write',
	state: 'waiting',
	target: { ownerNote: '', spreadsheetTitle: 'Hiring tracker', tabTitle: 'Full time' }
};

function fakeStore(accounts: { email: string; scopes: string[] }[] = []) {
	const seen: Seen[] = [];

	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init?: { body?: string; method?: string; headers?: Record<string, string> }) => {
			if (url.endsWith('/api/ui-token')) return Response.json({ token: 'page-token' });

			if (url.endsWith('/api/google/accounts')) return Response.json({ accounts });

			if (url.includes('/api/log') || url.endsWith('/api/connectors') || url.includes('/api/connectors/')) return Response.json({});

			seen.push({ body: init?.body ? JSON.parse(init.body) : null, method: init?.method ?? 'GET', token: init?.headers?.['x-margin-ui'] ?? null, url: url.replace(/^.*\/api/, '/api') });

			if (url.endsWith('/api/google/tool')) return Response.json({ text: 'ok' });

			return Response.json({ change: RECORD });
		})
	);

	return seen;
}

afterEach(() => vi.unstubAllGlobals());

describe('the page tells the store which chat a change belongs to', () => {
	it('sends convId in the body of every Google tool call', async () => {
		const seen = fakeStore();

		await executeGoogleTool('sheets_update', { account: 'ana@example.com', cells: [{ cell: 'C296', value: 'Closed' }], id: 'abc' }, 'chat-1');
		await executeGoogleTool('gmail_search', { account: 'ana@example.com', query: 'x' }, 'chat-1');

		const calls = seen.filter((s) => s.url === '/api/google/tool');

		expect(calls.map((c) => c.body?.convId)).toEqual(['chat-1', 'chat-1']);
		expect(calls[0].body).toMatchObject({ args: { account: 'ana@example.com', cells: [{ cell: 'C296', value: 'Closed' }], id: 'abc' }, tool: 'sheets_update' });
		expect(calls[0].token).toBe('page-token');
	});

	it('sends no convId when there is no chat (the store then refuses a change)', async () => {
		const seen = fakeStore();

		await executeGoogleTool('sheets_update', { account: 'ana@example.com', cells: [{ cell: 'C296', value: 'Closed' }], id: 'abc' }, null);

		expect(seen[0].body).not.toHaveProperty('convId');
	});

	it('Deny and Undo name the chat; the record is read with the page token', async () => {
		const seen = fakeStore();

		await getChange('c-0123456789ab', 'chat-1');
		await denyChange('c-0123456789ab', 'chat-1');
		await undoChange('c-0123456789ab', 'chat-1');

		expect(seen.map((s) => [s.method, s.url, s.token])).toEqual([
			['GET', '/api/changes/c-0123456789ab?convId=chat-1', 'page-token'],
			['POST', '/api/changes/deny', 'page-token'],
			['POST', '/api/changes/undo', 'page-token']
		]);
		expect(seen[1].body).toEqual({ convId: 'chat-1', id: 'c-0123456789ab' });
		expect(seen[2].body).toEqual({ convId: 'chat-1', id: 'c-0123456789ab' });
	});
});

describe('approving is the desktop app', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('asks the desktop app with the id and nothing else, and never calls the store itself', async () => {
		const seen = fakeStore();
		const run = vi.fn(async () => ({ change: { ...RECORD, state: 'written' }, ok: true }));

		vi.stubGlobal('window', { desktop: { schedule: { run } } });

		const outcome = await approveChange('c-0123456789ab', 'chat-1');

		expect(run).toHaveBeenCalledWith('approve-change', { id: 'c-0123456789ab' });
		expect(seen.some((s) => s.url.includes('/approve'))).toBe(false); // the page has no way to approve
		expect(outcome).toMatchObject({ cancelled: false, ok: true });
		expect(outcome.change?.state).toBe('written');
	});

	it('reports a Cancel, and says so plainly when this is not the desktop app', async () => {
		fakeStore();
		vi.stubGlobal('window', { desktop: { schedule: { run: async () => ({ cancelled: true, ok: false }) } } });
		expect(await approveChange('c-0123456789ab', 'chat-1')).toMatchObject({ cancelled: true, ok: false });
		vi.stubGlobal('window', {});
		expect(await approveChange('c-0123456789ab', 'chat-1')).toMatchObject({ error: expect.stringContaining('desktop app'), ok: false });
	});
});

describe('the model is offered sheets_update only for an account that allowed Sheets: edit', () => {
	const names = () => toolsStore.browserTools.map((t) => t.function.name);

	it('not with accounts that only read, yes once one allowed it, and not again after it is dropped', async () => {
		fakeStore([{ email: 'a@x.com', scopes: ['gmail', 'drive'] }]);
		await toolsStore.refreshGoogleAccounts();
		expect(names()).toContain('sheets_read');
		expect(names()).not.toContain('sheets_update');

		fakeStore([{ email: 'a@x.com', scopes: ['gmail', 'drive'] }, { email: 'b@x.com', scopes: ['sheets_edit'] }]);
		await toolsStore.refreshGoogleAccounts();
		expect(names()).toContain('sheets_update');

		fakeStore([{ email: 'a@x.com', scopes: ['gmail'] }]);
		await toolsStore.refreshGoogleAccounts();
		expect(names()).not.toContain('sheets_update');
	});
});
