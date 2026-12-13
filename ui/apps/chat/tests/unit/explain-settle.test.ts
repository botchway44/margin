import { settle } from '#lib/explain/settle.ts';
import { describe, expect, it } from 'vitest';

const pass = { ok: true } as const;
const fail = (error: string) => ({ error, ok: false }) as const;

describe('test, repair twice at most, then give up', () => {
	it('shows a page that passes the first time, with no model call', async () => {
		let asked = 0;

		const out = await settle({ ask: async () => (asked++, null), source: 'A', test: async () => pass });

		expect(out).toEqual({ ok: true, repairs: 0, source: 'A' });
		expect(asked).toBe(0);
	});

	it('sends only the error text, never the page, and shows the repaired page', async () => {
		const sent: string[] = [];
		const out = await settle({
			ask: async (error) => (sent.push(error), 'B'),
			source: 'A-with-secret-page-text',
			test: async (s) => (s === 'B' ? pass : fail('x is not defined'))
		});

		expect(out).toEqual({ ok: true, repairs: 1, source: 'B' });
		expect(sent).toEqual(['x is not defined']);
		expect(sent.join()).not.toContain('secret-page-text');
	});

	it('stops after two repairs and keeps the last error', async () => {
		let asked = 0;

		const out = await settle({ ask: async () => `P${++asked}`, source: 'A', test: async (s) => fail(`bad ${s}`) });

		expect(asked).toBe(2);
		expect(out).toEqual({ error: 'bad P2', ok: false, repairs: 2, source: 'A' });
	});

	it('gives up at once when the model gives nothing back', async () => {
		const out = await settle({ ask: async () => null, source: 'A', test: async () => fail('no') });

		expect(out).toEqual({ error: 'no', ok: false, repairs: 0, source: 'A' });
	});

	it('reports each state for the card to show', async () => {
		const states: string[] = [];

		await settle({ ask: async () => 'B', onState: (s) => states.push(s), source: 'A', test: async (s) => (s === 'B' ? pass : fail('e')) });
		expect(states).toEqual(['checking', 'repairing:1', 'checking']);
	});

	it('treats a throwing test or model call as a failure, not a crash', async () => {
		const out = await settle({ ask: async () => { throw new Error('offline'); }, source: 'A', test: async () => fail('e') });

		expect(out.ok).toBe(false);
	});
});
