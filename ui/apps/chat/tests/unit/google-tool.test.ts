import { describe, expect, it } from 'vitest';
import {
	buildGoogleToolDefinitions,
	connectBlocker,
	formatGoogleReply,
	GOOGLE_TOOLS,
	scopeWords,
	toGoogleRequest
} from '#lib/utils/google-tool.ts';
import { accountList, formatJob, toScheduleRequest, buildScheduleToolDefinitions } from '#lib/utils/schedule-tool.ts';

describe('google tools', () => {
	it('builds the four read-only tools and nothing that sends or changes mail', () => {
		const names = buildGoogleToolDefinitions().map((t) => t.function.name);

		expect(names).toEqual([...GOOGLE_TOOLS]);
		expect(names.some((n) => /send|delete|modify|write/.test(n))).toBe(false);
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
		expect(formatJob({ approved: true, enabled: true, googleAccounts: ['a@x.com'], id: 'j-1', lastAnswer: '', lastRun: null, lastStatus: null, name: 'n', nextRun: null, prompt: 'p', runs: 0, schedule: 'every 1h' })).toContain('may read mail and calendar of: a@x.com');
	});
});
