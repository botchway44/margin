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
	it('is exactly the mapped variant (C-153): a header, then one line per source with its tools and the account to pass', () => {
		const text = connectedSourcesHint(FAKE_CONNECTORS, all(FAKE_CONNECTORS));
		const [header, ...lines] = text.split('\n');

		expect(header).toBe('Connected sources (the person signed in; use these tools for them, not the browser, web or disk):');
		expect(lines).toHaveLength(1); // only Notebooks has a signed-in account
		expect(lines[0]).toMatch(/^- Notebooks \(account home \(Plain text notes\), .*\): notes_read.*\. Pass account="home"/);
		expect(text).not.toContain('Use them first');
	});
	it('names every connected account of a source, what each allowed, and the tools', () => {
		const list = [google([{ id: 'a@gmail.com', description: 'mail, calendar' }, { id: 'b@work.org', description: 'files' }])];
		const text = connectedSourcesHint(list, all(list));

		expect(text).toContain('a@gmail.com');
		expect(text).toContain('mail, calendar');
		expect(text).toContain('b@work.org');
		expect(text).toContain('gmail_search');
		expect(text.split(/\s+/).length).toBeLessThan(90);
	});
	it('works for a source the app has never heard of, with no change to the app', () => {
		const text = connectedSourcesHint(FAKE_CONNECTORS, all(FAKE_CONNECTORS));

		expect(text).toContain('Notebooks');
		expect(text).toContain('home (Plain text notes)');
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
