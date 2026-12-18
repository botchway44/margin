// C-442 (2): a message's `children` list is read-modify-written, so two branches made at once (or an add with a remove) must not drop one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '#lib/services/database.service.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';

type Doc = { id: string; children?: string[] };
type StoreBody = { ids?: string[]; docs?: Doc[] };

function isStoreBody(value: object): value is StoreBody {
	return (!('ids' in value) || Array.isArray(value.ids)) && (!('docs' in value) || Array.isArray(value.docs));
}

const tables = { messages: new Map<string, Doc>(), conversations: new Map<string, Doc>() };

function answer(body: object): Response {
	return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status: 200 });
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeEach(() => {
	vi.useFakeTimers();
	tables.messages.clear();
	tables.conversations.clear();
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input.toString());
		const [, , name, action] = url.pathname.split('/');
		const table = name === 'messages' ? tables.messages : tables.conversations;
		const parsed: object = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
		const body: StoreBody = isStoreBody(parsed) ? parsed : {};

		if (action === 'get') return answer((body.ids ?? []).map((id) => (table.has(id) ? structuredClone(table.get(id)) : null)));

		await wait(5);
		if (action === 'add' || action === 'put') for (const doc of body.docs ?? []) table.set(doc.id, structuredClone(doc));
		if (action === 'delete') for (const id of body.ids ?? []) table.delete(id);

		return answer({});
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function newMessage(convId: string, text: string): Omit<DatabaseMessage, 'id'> {
	return { children: [], content: text, convId, parent: 'root', role: 'user', timestamp: 1, type: 'text', toolCalls: '' };
}

describe('children of a message under concurrent changes', () => {
	it('two branches made at once under one parent both stay in its children', async () => {
		tables.messages.set('root', { id: 'root', children: [] });

		const a = DatabaseService.createMessageBranch(newMessage('c1', 'a'), 'root');
		const b = DatabaseService.createMessageBranch(newMessage('c1', 'b'), 'root');

		await vi.runAllTimersAsync();
		const [one, two] = await Promise.all([a, b]);

		expect([...(tables.messages.get('root')?.children ?? [])].sort()).toEqual([one.id, two.id].sort());
	});

	it('an add and a remove at once: the new child is kept and the removed one is gone', async () => {
		tables.messages.set('root', { id: 'root', children: ['old'] });
		tables.messages.set('old', { id: 'old', children: [], parent: 'root' } as Doc);

		const add = DatabaseService.createMessageBranch(newMessage('c1', 'new'), 'root');
		const remove = DatabaseService.deleteMessage('old');

		await vi.runAllTimersAsync();
		const created = await add;

		await remove;
		expect(tables.messages.get('root')?.children).toEqual([created.id]);
	});
});
