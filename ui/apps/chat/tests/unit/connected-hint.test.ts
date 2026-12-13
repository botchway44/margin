import { describe, expect, it } from 'vitest';
import { connectedSourcesHint } from '#lib/utils/connected-hint.ts';
import { withLearningNotes } from '#lib/services/chat.service.ts';
import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import type { ConnectorInfo } from '#lib/utils/connectors.ts';
import { FAKE_CONNECTORS, NOTES, STORE_CONNECTORS } from './connectors-fixture.ts';

const google = (accounts: { id: string; description: string; ok?: boolean }[]): ConnectorInfo => {
	const base = STORE_CONNECTORS.find((c) => c.id === 'google');

	if (!base) throw new Error('fixture has no google connector');

	return { ...base, setupNeeded: null, accounts: accounts.map((a) => ({ id: a.id, label: a.id, description: a.description, note: '', ok: a.ok ?? true })) };
};
const all = (list: ConnectorInfo[]) => new Set(list.flatMap((c) => c.tools));

describe('connectedSourcesHint', () => {
	it('produces the exact mapped text for the Google example', () => {
		const ACCOUNT = 'sam@example.com';
		const list = [google([{ id: ACCOUNT, description: 'Gmail, Calendar, Drive, Contacts, Tasks' }])];
		const text = connectedSourcesHint(list, all(list));
		const expected = [
			'Connected sources (the person signed in; use these tools for them, not the browser, web or disk):',
			`- Google (account ${ACCOUNT}, reads; changes only after the person approves): calendar_list = events and meetings; gmail_search / gmail_read = email; drive_search / drive_read = Drive files; sheets_info / sheets_read / sheets_search = spreadsheets: tabs, ranges, find a row; contacts_search = people and phone numbers; tasks_list = to-dos; google_accounts = which accounts are connected; sheets_update = change spreadsheet cells; the person approves each change first. Pass account="${ACCOUNT}".`
		].join('\n');

		expect(text).toBe(expected);
	});

	it('produces one line per source', () => {
		const FIGMA: ConnectorInfo = {
			accounts: [{ description: 'Design files', id: 'sam-figma', label: 'Sam', note: '', ok: true }],
			default: false, description: 'Reads Figma files.', excludes: [], hasAccounts: true, hint: '', id: 'figma', keywords: ['figma'],
			label: 'Figma', maxAccounts: 1, readOnly: true, setupNeeded: null, tag: 'design', tools: ['figma_get_file']
		};
		const list = [
			google([{ id: 'sam@example.com', description: 'Gmail, Calendar, Drive, Contacts, Tasks' }]),
			FIGMA
		];
		const text = connectedSourcesHint(list, all(list));
		const lines = text.split('\n');

		expect(lines).toHaveLength(3);
		expect(lines[0]).toContain('Connected sources');
		expect(lines[1]).toContain('Google');
		expect(lines[2]).toContain('Figma');
	});

	it('includes Pass account= when accounts exist', () => {
		const list = [google([{ id: 'sam@example.com', description: 'Gmail, Calendar, Drive, Contacts, Tasks' }])];
		const text = connectedSourcesHint(list, all(list));

		expect(text).toContain('Pass account="sam@example.com"');
	});

	it('an unknown tool appears by name only with no invented description', () => {
		const text = connectedSourcesHint(FAKE_CONNECTORS, all(FAKE_CONNECTORS));

		expect(text).toContain('notes_read');
		expect(text).not.toContain('notes_read =');
	});

	it('works for a source the app has never heard of, with no change to the app', () => {
		const text = connectedSourcesHint(FAKE_CONNECTORS, all(FAKE_CONNECTORS));

		expect(text).toContain('Notebooks');
		expect(text).toContain('home');
		expect(text).toContain('notes_read');
	});

	it('is empty when nothing is connected, or an account needs reconnecting, or its tools are not offered', () => {
		expect(connectedSourcesHint(STORE_CONNECTORS, all(STORE_CONNECTORS))).toBe('');
		expect(connectedSourcesHint([], new Set())).toBe('');
		const stale = [google([{ id: 'a@gmail.com', description: 'mail', ok: false }])];
		expect(connectedSourcesHint(stale, all(stale))).toBe('');
		expect(connectedSourcesHint([NOTES], new Set())).toBe('');
	});

	it('never carries a token-shaped value (only labels and tool names are used)', () => {
		const text = connectedSourcesHint(FAKE_CONNECTORS, all(FAKE_CONNECTORS));

		expect(text).not.toMatch(/token|secret|ya29|Bearer/i);
	});
});

describe('the hint in a request', () => {
	const chat = [{ role: MessageRole.USER, content: 'check my notes' }] as ApiChatMessageData[];

	it('goes in the system message once, and not into the saved messages', () => {
		const hint = connectedSourcesHint([NOTES], all([NOTES]));
		const out = withLearningNotes(chat, '', hint);

		expect(out[0].role).toBe(MessageRole.SYSTEM);
		expect(String(out[0].content)).toContain('Notebooks');
		expect(chat).toHaveLength(1);
		expect(withLearningNotes(out, '', hint)).toBe(out);
	});
});

describe('the order of the notes in a request', () => {
	const chat = [{ role: MessageRole.USER, content: 'hi' }] as ApiChatMessageData[];

	it('puts the connected-sources line before the pinned facts, and the volatile connector list last', () => {
		const out = String(withLearningNotes(chat, 'PINNED-FACTS', 'CONNECTED-LINE', 'CONNECTOR-LIST')[0].content);

		expect(out.indexOf('CONNECTED-LINE')).toBeGreaterThan(-1);
		expect(out.indexOf('CONNECTED-LINE')).toBeLessThan(out.indexOf('PINNED-FACTS'));
		expect(out.indexOf('PINNED-FACTS')).toBeLessThan(out.indexOf('CONNECTOR-LIST'));
	});
});