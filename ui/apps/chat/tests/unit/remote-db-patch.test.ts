// C-447 (S3): the app saves a change as ONE row patch the store merges under its lock, and falls back to get+put on an old store.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '#lib/services/database.service.ts';
import { Table } from '#lib/services/remote-db.ts';
import { resetPatchSupport } from '#lib/services/row-patch.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';

type Doc = { id: string; [field: string]: string | number | boolean | string[] | undefined };
type Call = { action: string; table: string; body: { ids?: string[]; docs?: Doc[]; patches?: Patch[] } };
type Patch = { id: string; set?: Record<string, string | number | boolean>; unset?: string[]; append?: Record<string, string[]>; remove?: Record<string, string[]> };

let calls: Call[];
let rows: { conversations: Map<string, Doc>; messages: Map<string, Doc> };
let mode: 'new' | 'old' | 'offline' | 'conflict' | 'broken' | 'noroute';

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function answer(body: object, status = 200): Response {
	return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });
}

function isCall(value: object): value is Call['body'] {
	return (!('ids' in value) || Array.isArray(value.ids));
}

beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	calls = [];
	mode = 'new';
	resetPatchSupport();
	rows = { conversations: new Map(), messages: new Map() };
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input.toString());
		const [, , table, action] = url.pathname.split('/');
		const parsed: object = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
		const body = isCall(parsed) ? parsed : {};
		const store = table === 'messages' ? rows.messages : rows.conversations;

		calls.push({ action, table, body });

		if (action === 'get') return answer((body.ids ?? []).map((id) => (store.has(id) ? structuredClone(store.get(id)) : null)));
		if (action === 'put' || action === 'add') {
			for (const doc of body.docs ?? []) store.set(doc.id, structuredClone(doc));
			return answer({});
		}
		if (action !== 'patch') return answer({});
		if (mode === 'old') return answer({ error: 'unknown action: patch' }, 404);
		if (mode === 'noroute') return answer({ error: 'no such route' }, 404);
		if (mode === 'offline') throw new TypeError('fetch failed');
		if (mode === 'conflict') return answer({ error: 'expected value differs' }, 409);
		if (mode === 'broken') return answer({ error: 'boom' }, 500);

		// the first of two quick changes is slow to arrive: only the order the app sends them in keeps the later one last
		if (body.patches?.[0]?.set?.name === 'first') await wait(40);

		const patched: number[] = [];

		for (const op of body.patches ?? []) {
			const row = store.get(op.id);

			if (!row) {
				patched.push(0);
				continue;
			}
			Object.assign(row, op.set ?? {});
			for (const field of op.unset ?? []) delete row[field];
			for (const [field, ids] of Object.entries(op.append ?? {})) {
				const list = Array.isArray(row[field]) ? row[field] : [];

				row[field] = [...list, ...ids.filter((id) => !list.includes(id))];
			}
			for (const [field, ids] of Object.entries(op.remove ?? {})) if (Array.isArray(row[field])) row[field] = row[field].filter((id) => !ids.includes(id));
			patched.push(1);
		}

		return answer({ patched, docs: [] });
	});
});

afterEach(() => vi.restoreAllMocks());

const conversations = () => new Table<Doc>('conversations');
const actions = () => calls.map((c) => `${c.table}/${c.action}`);

describe('Table.update with an object', () => {
	it('is exactly one patch request: no get, no put', async () => {
		rows.conversations.set('c1', { id: 'c1', name: 'old', archived: true });

		const result = await conversations().update('c1', { name: 'new', archived: undefined });

		expect(result).toBe(1);
		expect(actions()).toEqual(['conversations/patch']);
		expect(calls[0].body.patches).toEqual([{ id: 'c1', set: { name: 'new' }, unset: ['archived'] }]);
		expect(rows.conversations.get('c1')).toEqual({ id: 'c1', name: 'new' });
	});

	it('returns 0 for a row the store does not have, and writes nothing', async () => {
		expect(await conversations().update('gone', { name: 'x' })).toBe(0);
		expect(actions()).toEqual(['conversations/patch']);
		expect(rows.conversations.size).toBe(0);
	});

	it('never sends a field the patch may not change: such an update goes get + put', async () => {
		rows.conversations.set('c1', { id: 'c1', name: 'a' });

		await conversations().update('c1', { workspaceId: 'w1' });

		expect(actions()).toEqual(['conversations/get', 'conversations/put']);
	});

	it('the function form stays get + put on the row chain', async () => {
		rows.messages.set('m1', { id: 'm1', content: 'a' });

		await new Table<Doc>('messages').update('m1', (row) => ({ content: `${String(row.content)}!` }));

		expect(actions()).toEqual(['messages/get', 'messages/put']);
	});

	it('a read-only table still refuses', async () => {
		await expect(conversations().readOnly().update('c1', { name: 'x' })).rejects.toThrow('ReadOnlyError');
		expect(calls).toEqual([]);
	});
});

describe('Table.bulkPatch', () => {
	it('is one POST for many rows and answers each row', async () => {
		rows.conversations.set('a', { id: 'a' });
		rows.conversations.set('b', { id: 'b' });

		const patched = await conversations().bulkPatch([
			{ id: 'a', set: { pinned: true } },
			{ id: 'nope', set: { pinned: true } },
			{ id: 'b', unset: ['archived'] }
		]);

		expect(patched).toEqual([1, 0, 1]);
		expect(actions()).toEqual(['conversations/patch']);
	});

	it('sends nothing for no ops', async () => {
		expect(await conversations().bulkPatch([])).toEqual([]);
		expect(calls).toEqual([]);
	});
});

function newMessage(text: string): Omit<DatabaseMessage, 'id'> {
	return { children: [], content: text, convId: 'c1', parent: 'root', role: 'user', timestamp: 1, type: 'text', toolCalls: '' };
}

describe('the places that changed a list or a flag of a whole row', () => {
	it('a new branch appends its id to the parent with one patch, never a whole-row put of the parent', async () => {
		rows.messages.set('root', { id: 'root', children: ['x'] });

		const made = await DatabaseService.createMessageBranch(newMessage('hi'), 'root');

		expect(calls.filter((c) => c.table === 'messages' && c.action === 'patch').map((c) => c.body.patches)).toContainEqual([{ id: 'root', append: { children: [made.id] } }]);
		expect(calls.filter((c) => c.action === 'put')).toEqual([]);
		expect(rows.messages.get('root')?.children).toEqual(['x', made.id]);
	});

	it('deleting a message removes its id from the parent with one patch', async () => {
		rows.messages.set('root', { id: 'root', children: ['m1', 'm2'] });
		rows.messages.set('m1', { id: 'm1', children: [], parent: 'root', convId: 'c1' });

		await DatabaseService.deleteMessage('m1');

		expect(calls.filter((c) => c.action === 'patch').map((c) => c.body.patches)).toContainEqual([{ id: 'root', remove: { children: ['m1'] } }]);
		expect(rows.messages.get('root')?.children).toEqual(['m2']);
	});

	it('archiving many chats is one patch that sets archived, with no get and no put', async () => {
		rows.conversations.set('a', { id: 'a', currNode: 'n1' });
		rows.conversations.set('b', { id: 'b', currNode: 'n2' });

		await DatabaseService.bulkSetConversationsArchived(['a', 'b'], true);

		expect(actions()).toEqual(['conversations/patch']);
		expect(calls[0].body.patches).toEqual([
			{ id: 'a', set: { archived: true } },
			{ id: 'b', set: { archived: true } }
		]);
	});

	it('pinning sets pinned and drops archived; unpinning only sets pinned false; currNode is never in a patch', async () => {
		rows.conversations.set('a', { id: 'a', archived: true, currNode: 'n1' });
		rows.conversations.set('b', { id: 'b', pinned: true, currNode: 'n2' });

		await DatabaseService.bulkToggleConversationPins(['a', 'b'], 99);

		expect(calls.filter((c) => c.action === 'put')).toEqual([]);
		expect(calls.find((c) => c.action === 'patch')?.body.patches).toEqual([
			{ id: 'a', set: { pinned: true, pinnedAt: 99 }, unset: ['archived'] },
			{ id: 'b', set: { pinned: false } }
		]);
		expect(rows.conversations.get('a')).toEqual({ id: 'a', pinned: true, pinnedAt: 99, currNode: 'n1' });
	});
});

describe('an old store (404 unknown action: patch)', () => {
	it('falls back to get + put, once, and stops asking for patch afterwards', async () => {
		mode = 'old';
		rows.conversations.set('c1', { id: 'c1', name: 'a' });

		expect(await conversations().update('c1', { name: 'b' })).toBe(1);
		expect(rows.conversations.get('c1')?.name).toBe('b');
		expect(await conversations().update('c1', { name: 'c' })).toBe(1);
		expect(rows.conversations.get('c1')?.name).toBe('c');
		expect(actions().filter((a) => a.endsWith('/patch'))).toHaveLength(1);
	});

	it('bulkPatch with append and remove works through the fallback', async () => {
		mode = 'old';
		rows.messages.set('p', { id: 'p', children: ['a', 'b'] });

		await new Table<Doc>('messages').bulkPatch([{ id: 'p', append: { children: ['c', 'a'] } }, { id: 'p', remove: { children: ['b'] } }]);

		expect(rows.messages.get('p')?.children).toEqual(['a', 'c']);
	});

	it('the fallback of a missing row answers 0 and writes nothing', async () => {
		mode = 'old';

		expect(await conversations().patch('gone', { set: { name: 'x' } })).toBe(0);
		expect(actions().filter((a) => a.endsWith('/put'))).toEqual([]);
	});

	it('the whole-row flows still work on an old store', async () => {
		mode = 'old';
		rows.messages.set('root', { id: 'root', children: [] });
		rows.conversations.set('a', { id: 'a' });

		const made = await DatabaseService.createMessageBranch(newMessage('hi'), 'root');
		await DatabaseService.bulkSetConversationsArchived(['a'], true);

		expect(rows.messages.get('root')?.children).toEqual([made.id]);
		expect(rows.conversations.get('a')?.archived).toBe(true);
	});
});

describe('failures are not mistaken for an old store', () => {
	it('a network error rejects and the next update tries patch again', async () => {
		mode = 'offline';
		rows.conversations.set('c1', { id: 'c1' });

		await expect(conversations().update('c1', { name: 'x' })).rejects.toThrow();

		mode = 'new';
		expect(await conversations().update('c1', { name: 'y' })).toBe(1);
		expect(actions().filter((a) => a.endsWith('/patch'))).toHaveLength(2);
		expect(actions().filter((a) => a.endsWith('/put'))).toEqual([]);
	});

	it('a 409 is not reported as "id already exists" and does not flip the fallback', async () => {
		mode = 'conflict';

		const failure = await conversations().update('c1', { name: 'x' }).catch((error: Error) => error);

		expect(failure).toBeInstanceOf(Error);
		expect((failure instanceof Error ? failure.message : '')).not.toContain('ConstraintError');
		mode = 'new';
		rows.conversations.set('c1', { id: 'c1' });
		await conversations().update('c1', { name: 'y' });
		expect(actions().filter((a) => a.endsWith('/put'))).toEqual([]);
	});

	it('a 500 rejects and writes nothing by another route', async () => {
		mode = 'broken';
		rows.conversations.set('c1', { id: 'c1' });

		await expect(conversations().update('c1', { name: 'x' })).rejects.toThrow();
		expect(actions()).toEqual(['conversations/patch']);
	});
});

describe('changes to one row arrive in the order they were made', () => {
	it('two quick updates of one field: the later one wins even when the earlier is slower', async () => {
		rows.conversations.set('c1', { id: 'c1', name: 'start' });

		const first = conversations().update('c1', { name: 'first' });
		const second = conversations().update('c1', { name: 'second' });

		await Promise.all([first, second]);
		expect(rows.conversations.get('c1')?.name).toBe('second');
	});

	it('a bulkPatch naming the same row waits for the earlier patch of it, and rows apart do not wait', async () => {
		rows.conversations.set('c1', { id: 'c1', name: 'start' });
		rows.conversations.set('c2', { id: 'c2', name: 'start' });

		const first = conversations().patch('c1', { set: { name: 'first' } });
		const batch = conversations().bulkPatch([{ id: 'c1', set: { name: 'second' } }, { id: 'c2', set: { name: 'other' } }]);

		await Promise.all([first, batch]);
		expect(rows.conversations.get('c1')?.name).toBe('second');
		expect(rows.conversations.get('c2')?.name).toBe('other');
	});
});

describe('the old-store fallback', () => {
	it('warns once, and tries patch again after a few minutes', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		mode = 'old';
		rows.conversations.set('c1', { id: 'c1' });

		await conversations().update('c1', { name: 'a' });
		await conversations().update('c1', { name: 'b' });
		expect(console.warn).toHaveBeenCalledTimes(1);
		expect(actions().filter((a) => a.endsWith('/patch'))).toHaveLength(1);

		vi.setSystemTime(Date.now() + 6 * 60_000);
		mode = 'new';
		await conversations().update('c1', { name: 'c' });
		expect(actions().filter((a) => a.endsWith('/patch'))).toHaveLength(2);
		expect(rows.conversations.get('c1')?.name).toBe('c');
		vi.useRealTimers();
	});

	it('a 404 that is not "unknown action: patch" is an error and does not turn the fallback on', async () => {
		mode = 'noroute';
		rows.conversations.set('c1', { id: 'c1' });

		await expect(conversations().update('c1', { name: 'x' })).rejects.toThrow();
		mode = 'new';
		await conversations().update('c1', { name: 'y' });
		expect(actions().filter((a) => a.endsWith('/put'))).toEqual([]);
		expect(console.warn).not.toHaveBeenCalled();
	});

	it('remove on a field the row does not have leaves the row as it is', async () => {
		mode = 'old';
		rows.messages.set('m', { id: 'm', content: 'x' });

		await new Table<Doc>('messages').patch('m', { remove: { children: ['a'] } });

		expect(rows.messages.get('m')).toEqual({ id: 'm', content: 'x' });
	});
});
