import { describeTail, logEvent } from '#lib/services/runlog.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('describeTail', () => {
	it('shows the last roles and what they carry, and no text', () => {
		const tail = describeTail([
			{ content: 'secret chat text', role: 'user' },
			{ content: '', role: 'assistant', tool_calls: [{}] },
			{ content: 'file contents', role: 'tool' },
			{ content: '', role: 'assistant' },
			{ content: 'x', role: 'assistant' }
		]);

		expect(tail).toEqual(['user', 'assistant(tool_calls:1,empty)', 'tool', 'assistant(empty)', 'assistant']);
		expect(JSON.stringify(tail)).not.toContain('secret');
	});

	it('keeps only the last few and survives no messages', () => {
		expect(describeTail(Array.from({ length: 20 }, () => ({ content: 'a', role: 'user' })), 3)).toHaveLength(3);
		expect(describeTail(undefined)).toEqual([]);
	});
});

describe('logEvent', () => {
	it('posts the event to the store and never throws, even when the store is down', async () => {
		const calls: unknown[] = [];

		vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => (calls.push(JSON.parse(String(init.body))), new Response('{}'))));
		logEvent('request_failed', 'c1', { status: 400 });

		expect(calls).toEqual([{ convId: 'c1', data: { status: 400 }, kind: 'request_failed' }]);

		vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('down'))));
		expect(() => logEvent('x', null, {})).not.toThrow();

		vi.stubGlobal('fetch', vi.fn(() => { throw new Error('sync failure'); }));
		expect(() => logEvent('x', null, {})).not.toThrow();
	});
});
