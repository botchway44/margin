import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Table } from '#lib/services/remote-db.ts';

type Row = { id: string; content: string; model?: string; completionId?: string; toolCalls?: string };

/** A fake store where each request has its own latency: the same wire, answered in a different order than sent. */
let rows: Map<string, Row>;
let delays: number[];
let failNextPut: boolean;
let writing: number;
let peak: number;

function answer(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeEach(() => {
	vi.useFakeTimers();
	rows = new Map();
	delays = [];
	failNextPut = false;
	writing = 0;
	peak = 0;
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input.toString());
		const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
		const delay = delays.shift() ?? 0;

		if (url.pathname.endsWith('/put')) {
			// the store keeps the row as it was sent; the request takes `delay` to arrive
			const sent = structuredClone(body.docs[0]);
			const fail = failNextPut;

			failNextPut = false;
			writing += 1;
			peak = Math.max(peak, writing);
			await wait(delay);
			writing -= 1;
			if (fail) return answer({ error: 'boom' }, 500);
			rows.set(sent.id, sent);
			return answer({});
		}

		// get: the row is read when the request arrives, then the answer takes `delay` to come back
		const read = body.ids.map((id: string) => (rows.has(id) ? structuredClone(rows.get(id)) : null));

		await wait(delay);
		return answer(read);
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const messages = () => new Table<Row>('messages');

describe('Table.update on one row', () => {
	it('keeps every field when a slow early write meets a fast later one', async () => {
		rows.set('m', { id: 'm', content: '' });
		const table = messages();

		// requests in order: get(first), put(first), get(second), put(second); the first put is slow
		delays.push(0, 50, 0, 0);

		const first = table.update('m', { model: 'qwen' });
		const second = table.update('m', { content: 'the reply', toolCalls: '[]' });

		await vi.runAllTimersAsync();
		await Promise.all([first, second]);

		expect(rows.get('m')).toEqual({ id: 'm', content: 'the reply', model: 'qwen', toolCalls: '[]' });
	});

	it('keeps the fields of three overlapping writes', async () => {
		rows.set('m', { id: 'm', content: '' });
		const table = messages();

		delays.push(0, 90, 0, 40, 0, 0);

		const all = [
			table.update('m', { model: 'qwen' }),
			table.update('m', { completionId: 'cmpl-1' }),
			table.update('m', { content: 'the reply' })
		];

		await vi.runAllTimersAsync();
		await Promise.all(all);

		expect(rows.get('m')).toEqual({ id: 'm', content: 'the reply', model: 'qwen', completionId: 'cmpl-1' });
	});

	it('a failing write in the middle rejects for its own caller and the later write still lands', async () => {
		rows.set('m', { id: 'm', content: '' });
		const table = messages();

		delays.push(0, 30, 0, 10, 0, 0);

		const first = table.update('m', { model: 'qwen' });
		const failing = table.update('m', { completionId: 'cmpl-1' });
		const last = table.update('m', { content: 'the reply' });
		const failed = failing.then(
			() => 'ok',
			(error: Error) => error.message
		);

		// let the first put land, then make the next put (the middle update's) fail
		await vi.advanceTimersByTimeAsync(30);
		failNextPut = true;
		await vi.runAllTimersAsync();

		await expect(first).resolves.toBe(1);
		expect(await failed).not.toBe('ok');
		await expect(last).resolves.toBe(1);
		expect(rows.get('m')).toEqual({ id: 'm', content: 'the reply', model: 'qwen' });
	});

	it('a rejected update does not block the next one', async () => {
		rows.set('m', { id: 'm', content: '' });
		const table = messages();

		failNextPut = true;
		const failing = table.update('m', { model: 'qwen' });
		const next = table.update('m', { content: 'the reply' });
		const failed = failing.then(
			() => 'ok',
			(error: Error) => error.message
		);

		await vi.runAllTimersAsync();
		expect(await failed).not.toBe('ok');
		await expect(next).resolves.toBe(1);
		expect(rows.get('m')).toEqual({ id: 'm', content: 'the reply' });
	});

	it('an update of a row that is not there resolves 0 and the chain goes on', async () => {
		const table = messages();
		const missing = table.update('m', { content: 'x' });

		await vi.runAllTimersAsync();
		await expect(missing).resolves.toBe(0);

		rows.set('m', { id: 'm', content: '' });
		const later = table.update('m', { content: 'y' });

		await vi.runAllTimersAsync();
		await expect(later).resolves.toBe(1);
		expect(rows.get('m')?.content).toBe('y');
	});

	it('a read-only table still rejects an update', async () => {
		await expect(messages().readOnly().update('m', { content: 'x' })).rejects.toThrow('ReadOnlyError');
	});
});

describe('Table.update on different rows', () => {
	it('runs in parallel: no global lock', async () => {
		rows.set('a', { id: 'a', content: '' });
		rows.set('b', { id: 'b', content: '' });
		const table = messages();

		delays.push(0, 0, 100, 100);

		const a = table.update('a', { content: 'A' });
		const b = table.update('b', { content: 'B' });

		await vi.advanceTimersByTimeAsync(100);
		await Promise.all([a, b]);

		expect(peak).toBe(2);
		expect(rows.get('a')?.content).toBe('A');
		expect(rows.get('b')?.content).toBe('B');
	});
});
