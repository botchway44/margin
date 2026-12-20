import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Table } from '#lib/services/remote-db.ts';
import { resetPatchSupport } from '#lib/services/row-patch.ts';

type Row = { id: string; content: string; model?: string; completionId?: string; toolCalls?: string };

type Op = { id: string; set?: Partial<Row>; unset?: string[] };
type StoreBody = { ids?: string[]; docs?: Row[]; patches?: Op[] };

/** 'new': a store with the patch action (it merges at once). 'old': one without it (the app reads, merges and puts). */
let storeKind: 'new' | 'old' = 'new';

function isStoreBody(value: object): value is StoreBody {
	return (!('ids' in value) || Array.isArray(value.ids)) && (!('docs' in value) || Array.isArray(value.docs));
}

/** A fake store. How long a write takes depends on WHAT it carries (never on request order), so "the earlier write is slower" holds whatever the code does. */
let rows: Map<string, Row>;
let putDelay: (doc: Row) => number;
let failPut: (doc: Row) => boolean;
let writing: number;
let peak: number;

function answer(body: object, status = 200): Response {
	return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeEach(() => {
	resetPatchSupport();
	vi.useFakeTimers();
	rows = new Map();
	putDelay = () => 0;
	failPut = () => false;
	writing = 0;
	peak = 0;
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input.toString());
		const parsed: object = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
		const body: StoreBody = isStoreBody(parsed) ? parsed : {};

		if (url.pathname.endsWith('/patch')) {
			if (storeKind === 'old') return answer({ error: 'unknown action: patch' }, 404);
			const op = structuredClone(body.patches?.[0]);

			if (!op) return answer({}, 400);
			const carried: Row = { id: op.id, content: '', ...op.set };

			writing += 1;
			peak = Math.max(peak, writing);
			await wait(putDelay(carried));
			writing -= 1;
			if (failPut(carried)) return answer({ error: 'boom' }, 500);
			const row = rows.get(op.id);

			if (!row) return answer({ patched: [0], docs: [null] });
			// the store merges the change into the row as it is when the request is handled: no read in the app, no lost field
			rows.set(op.id, { ...row, ...op.set });

			return answer({ patched: [1], docs: [] });
		}

		if (url.pathname.endsWith('/put')) {
			const sent = structuredClone(body.docs?.[0]);

			if (!sent) return answer({}, 400);
			writing += 1;
			peak = Math.max(peak, writing);
			await wait(putDelay(sent));
			writing -= 1;
			if (failPut(sent)) return answer({ error: 'boom' }, 500);
			rows.set(sent.id, sent);
			return answer({});
		}

		// get: the row as it is when the request arrives
		return answer((body.ids ?? []).map((id) => (rows.has(id) ? structuredClone(rows.get(id)) : null)));
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const messages = () => new Table<Row>('messages');
const settled = (p: Promise<number>) =>
	p.then(
		() => 'ok',
		(error: Error) => error.message
	);

describe.each(['new', 'old'] as const)('Table.update on one row (%s store)', (kind) => {
	beforeEach(() => {
		storeKind = kind;
	});


	it('keeps every field when a slow early write meets a fast later one', async () => {
		rows.set('m1', { id: 'm1', content: '' });
		// the write that carries the model name (the earlier one) is slow; the one with the reply is fast
		putDelay = (doc) => (doc.model ? 50 : 0);

		const first = messages().update('m1', { model: 'qwen' });
		const second = messages().update('m1', { content: 'the reply', toolCalls: '[]' });

		await vi.runAllTimersAsync();
		await Promise.all([first, second]);

		expect(rows.get('m1')).toEqual({ id: 'm1', content: 'the reply', model: 'qwen', toolCalls: '[]' });
	});

	it('keeps the fields of three overlapping writes', async () => {
		rows.set('m2', { id: 'm2', content: '' });
		putDelay = (doc) => (doc.model ? 90 : doc.completionId ? 40 : 0);

		const all = [
			messages().update('m2', { model: 'qwen' }),
			messages().update('m2', { completionId: 'cmpl-1' }),
			messages().update('m2', { content: 'the reply' })
		];

		await vi.runAllTimersAsync();
		await Promise.all(all);

		expect(rows.get('m2')).toEqual({ id: 'm2', content: 'the reply', model: 'qwen', completionId: 'cmpl-1' });
	});

	it('a failing write in the middle rejects for its own caller and the later write still lands', async () => {
		rows.set('m3', { id: 'm3', content: '' });
		putDelay = (doc) => (doc.model ? 30 : doc.completionId ? 10 : 0);
		failPut = (doc) => doc.completionId === 'cmpl-1';

		const first = messages().update('m3', { model: 'qwen' });
		const failing = settled(messages().update('m3', { completionId: 'cmpl-1' }));
		const last = messages().update('m3', { content: 'the reply' });

		await vi.runAllTimersAsync();

		await expect(first).resolves.toBe(1);
		expect(await failing).not.toBe('ok');
		await expect(last).resolves.toBe(1);
		expect(rows.get('m3')).toEqual({ id: 'm3', content: 'the reply', model: 'qwen' });
	});

	it('a rejected update does not block the next one', async () => {
		rows.set('m4', { id: 'm4', content: '' });
		failPut = (doc) => doc.model === 'qwen';

		const failing = settled(messages().update('m4', { model: 'qwen' }));
		const next = messages().update('m4', { content: 'the reply' });

		await vi.runAllTimersAsync();
		expect(await failing).not.toBe('ok');
		await expect(next).resolves.toBe(1);
		expect(rows.get('m4')).toEqual({ id: 'm4', content: 'the reply' });
	});

	it('an update of a row that is not there resolves 0 and the chain goes on', async () => {
		const missing = messages().update('m5', { content: 'x' });

		await vi.runAllTimersAsync();
		await expect(missing).resolves.toBe(0);

		rows.set('m5', { id: 'm5', content: '' });
		const later = messages().update('m5', { content: 'y' });

		await vi.runAllTimersAsync();
		await expect(later).resolves.toBe(1);
		expect(rows.get('m5')?.content).toBe('y');
	});

	it('an updater form works out its change from the row as it is on its turn', async () => {
		rows.set('m6', { id: 'm6', content: 'a' });
		putDelay = (doc) => (doc.content === 'a!' ? 50 : 0);

		const one = messages().update('m6', (row) => ({ content: `${row.content}!` }));
		const two = messages().update('m6', (row) => ({ content: `${row.content}?` }));

		await vi.runAllTimersAsync();
		await Promise.all([one, two]);

		expect(rows.get('m6')?.content).toBe('a!?');
	});

	it('an updater that throws rejects for its caller and the next update still runs', async () => {
		rows.set('m7', { id: 'm7', content: '' });

		const bad = settled(
			messages().update('m7', () => {
				throw new Error('nope');
			})
		);
		const next = messages().update('m7', { content: 'ok' });

		await vi.runAllTimersAsync();
		expect(await bad).toBe('nope');
		await expect(next).resolves.toBe(1);
	});

	it('a read-only table still rejects an update', async () => {
		await expect(messages().readOnly().update('m8', { content: 'x' })).rejects.toThrow('ReadOnlyError');
	});
});

describe.each(['new', 'old'] as const)('Table.update on different rows (%s store)', (kind) => {
	beforeEach(() => {
		storeKind = kind;
	});


	it('runs in parallel: no global lock', async () => {
		rows.set('p1', { id: 'p1', content: '' });
		rows.set('p2', { id: 'p2', content: '' });
		putDelay = () => 100;

		const a = messages().update('p1', { content: 'A' });
		const b = messages().update('p2', { content: 'B' });

		await vi.advanceTimersByTimeAsync(100);
		await Promise.all([a, b]);

		expect(peak).toBe(2);
		expect(rows.get('p1')?.content).toBe('A');
		expect(rows.get('p2')?.content).toBe('B');
	});
});
