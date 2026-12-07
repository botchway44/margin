import { describe, expect, it } from 'vitest';
import {
	buildGoogleToolDefinitions,
	accountLine,
	connectBlocker,
	connectedAgo,
	matchesFilter,
	signInFailure,
	formatGoogleReply,
	GOOGLE_TOOLS,
	PERMISSIONS,
	scopeWords,
	toGoogleRequest
} from '#lib/utils/google-tool.ts';
import { accountList, formatJob, toScheduleRequest, buildScheduleToolDefinitions } from '#lib/utils/schedule-tool.ts';

describe('google tools', () => {
	it('builds the eight read-only tools and nothing that sends or changes anything', () => {
		const names = buildGoogleToolDefinitions().map((t) => t.function.name);

		expect(names).toEqual([...GOOGLE_TOOLS]);
		expect(names.some((n) => /send|delete|modify|write/.test(n))).toBe(false);
		expect(names).toEqual(expect.arrayContaining(['drive_search', 'drive_read', 'contacts_search', 'tasks_list']));
	});

	it('asks the store for the Drive, Contacts and Tasks tools, clamping counts and refusing bad arguments', () => {
		expect(toGoogleRequest('drive_search', { account: 'a@x.com', max_results: 99, query: " it's a \\ plan " })).toEqual({
			body: { args: { account: 'a@x.com', max_results: 20, query: "it's a \\ plan" }, tool: 'drive_search' } // sent as typed: the store does the escaping
		});
		expect(toGoogleRequest('drive_read', { account: 'a@x.com', id: ' f1 ' })).toEqual({ body: { args: { account: 'a@x.com', id: 'f1' }, tool: 'drive_read' } });
		expect(toGoogleRequest('contacts_search', { account: 'a@x.com', max_results: 0, query: 'kofi' })).toEqual({ body: { args: { account: 'a@x.com', max_results: 1, query: 'kofi' }, tool: 'contacts_search' } });
		expect(toGoogleRequest('tasks_list', { account: 'a@x.com', list_title: ' Home ', max_results: 500, show_completed: true })).toEqual({
			body: { args: { account: 'a@x.com', list_title: 'Home', max_results: 50, show_completed: true }, tool: 'tasks_list' }
		});
		expect(toGoogleRequest('tasks_list', { account: 'a@x.com', show_completed: 'yes' })).toEqual({ body: { args: { account: 'a@x.com', list_title: undefined, max_results: undefined, show_completed: undefined }, tool: 'tasks_list' } });
		expect(toGoogleRequest('drive_search', { account: 'a@x.com', query: ' ' })).toHaveProperty('error');
		expect(toGoogleRequest('drive_read', { account: 'a@x.com' })).toHaveProperty('error');
		expect(toGoogleRequest('contacts_search', { query: 'x' })).toHaveProperty('error');
	});

	it('lists one line per service in the Connect dialog: a label and a hint of at most three words', () => {
		expect(PERMISSIONS.map((p) => p.id)).toEqual(['gmail', 'calendar', 'drive', 'contacts', 'tasks']);

		for (const p of PERMISSIONS) {
			expect(p.label).toMatch(/^\w+$/);
			expect(p.note.split(' ').length).toBeLessThanOrEqual(3);
		}
	});

	it('says which services an account has in plain words', () => {
		expect(scopeWords(['gmail', 'drive', 'tasks', 'evil'])).toBe('Gmail (read), Drive (read), Tasks (read)');
		expect(accountLine({ connectedAt: null, email: 'a@x.com', needsReconnect: false, scopes: ['tasks', 'gmail'] })).toContain('Google \u00b7 Gmail, Tasks \u00b7 read-only');
	});

	it('asks the store for each tool and refuses bad arguments with a reason', () => {
		expect(toGoogleRequest('google_accounts', {})).toEqual({ body: { args: {}, tool: 'google_accounts' } });
		expect(toGoogleRequest('gmail_search', { account: ' a@x.com ', max_results: 99, query: ' from:bank ' })).toEqual({
			body: { args: { account: 'a@x.com', max_results: 20, query: 'from:bank' }, tool: 'gmail_search' }
		});
		expect(toGoogleRequest('gmail_read', { account: 'a@x.com', id: 'abc123' })).toEqual({ body: { args: { account: 'a@x.com', id: 'abc123' }, tool: 'gmail_read' } });
		expect(toGoogleRequest('calendar_list', { account: 'a@x.com', days_ahead: 400 })).toEqual({ body: { args: { account: 'a@x.com', days_ahead: 30 }, tool: 'calendar_list' } });
		expect(toGoogleRequest('gmail_search', { query: 'x' })).toHaveProperty('error');
		expect(toGoogleRequest('gmail_search', { account: 'a@x.com', query: ' ' })).toHaveProperty('error');
		expect(toGoogleRequest('gmail_read', { account: 'a@x.com' })).toHaveProperty('error');
		expect(toGoogleRequest('calendar_list', {})).toHaveProperty('error');
	});

	it('shows the store text, and permissions in plain words', () => {
		expect(formatGoogleReply({ text: 'hello' })).toBe('hello');
		expect(formatGoogleReply({})).toContain('nothing');
		expect(scopeWords(['gmail', 'calendar'])).toBe('Gmail (read), Calendar (read)');
		expect(scopeWords([])).toBe('no permissions');
	});
});

describe('the Connect button says why it is off', () => {
	const ready = { busy: false, client: { clientIdTail: 'x', configured: true, projectId: 'p' }, desktop: true, ticked: ['gmail' as const] };

	it('is on only with the desktop app, an uploaded client file and a ticked permission', () => {
		expect(connectBlocker(ready)).toBe('');
		expect(connectBlocker({ ...ready, desktop: false })).toContain('Open Margin');
		expect(connectBlocker({ ...ready, client: null })).toBe('Checking...');
		expect(connectBlocker({ ...ready, client: { clientIdTail: '', configured: false, projectId: '' } })).toBe('Upload your Google client file first.');
		expect(connectBlocker({ ...ready, ticked: [] })).toBe('Tick at least one permission.');
		expect(connectBlocker({ ...ready, busy: true })).toContain('Waiting for Google');
	});
});

describe('jobs and their Google accounts', () => {
	it('passes the accounts the model lists, trimmed, and nothing else', () => {
		expect(accountList([' a@x.com ', 5, '', 'b@y.com'])).toEqual(['a@x.com', 'b@y.com']);
		expect(accountList([])).toBeUndefined();
		expect(accountList('a@x.com')).toBeUndefined();
		expect(toScheduleRequest('schedule_create', { googleAccounts: ['a@x.com'], prompt: 'p', schedule: 'every 1h' })).toMatchObject({ body: { googleAccounts: ['a@x.com'] } });
		expect(toScheduleRequest('schedule_update', { googleAccounts: [], id: 'j-1' })).toMatchObject({ body: { googleAccounts: [], id: 'j-1' } });
	});

	it('describes the parameter plainly and shows the accounts in the job summary', () => {
		const create = buildScheduleToolDefinitions().find((t) => t.function.name === 'schedule_create');
		const prop = (create?.function.parameters as { properties: Record<string, { description: string; type: string }> }).properties.googleAccounts;

		expect(prop.type).toBe('array');
		expect(prop.description).toContain('read-only');
		expect(formatJob({ approved: true, enabled: true, googleAccounts: ['a@x.com'], id: 'j-1', lastAnswer: '', lastRun: null, lastStatus: null, name: 'n', nextRun: null, prompt: 'p', runs: 0, schedule: 'every 1h' })).toContain('may read (read-only) mail, calendar, files, contacts, tasks of: a@x.com');
	});
});

describe('connectors rows', () => {
	const now = Date.UTC(2026, 11, 6, 12, 0, 0);
	const ago = (seconds: number) => now / 1000 - seconds;

	it('says how long ago an account was connected', () => {
		expect(connectedAgo(ago(10), now)).toBe('just now');
		expect(connectedAgo(ago(5 * 60), now)).toBe('5 min ago');
		expect(connectedAgo(ago(3 * 3600), now)).toBe('3 h ago');
		expect(connectedAgo(ago(86400), now)).toBe('1 day ago');
		expect(connectedAgo(ago(3 * 86400), now)).toBe('3 days ago');
		expect(connectedAgo(null, now)).toBe('earlier');
	});

	it('writes the grey line under an account', () => {
		expect(accountLine({ connectedAt: ago(3 * 3600), email: 'a@x.com', needsReconnect: false, scopes: ['gmail', 'calendar'] }, now)).toBe('Google \u00b7 Gmail, Calendar \u00b7 read-only \u00b7 connected 3 h ago');
		expect(accountLine({ email: 'a@x.com', needsReconnect: true, scopes: ['gmail'] }, now)).toBe('Google \u00b7 Gmail \u00b7 read-only \u00b7 sign-in expired');
	});

	it('filters rows by every word, ignoring case', () => {
		expect(matchesFilter('Ann@X.com Google Gmail', 'gmail ann')).toBe(true);
		expect(matchesFilter('Ann@X.com Google Gmail', 'calendar')).toBe(false);
		expect(matchesFilter('anything', '  ')).toBe(true);
	});

	it('explains a failed sign-in, and says nothing for a cancel', () => {
		expect(signInFailure('Sign-in cancelled.')).toBeNull();
		expect(signInFailure('You did not allow access.')).toEqual({ detail: '', headline: 'You did not allow access.' });
		expect(signInFailure('invalid_grant')).toEqual({ detail: 'invalid_grant', headline: 'Google did not accept the sign-in' });
	});
});
