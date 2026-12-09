import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '#lib/services/database.service.ts';

/**
 * DatabaseService.readOnly hands the search_chats tool views of the tables that refuse every write (what Dexie's 'r'
 * transaction did). Every write method, on every table, must reject with ReadOnlyError before any request leaves.
 */
const doc = { id: 'x' };
const writes: [string, (table: Tables[keyof Tables]) => Promise<unknown>][] = [
	['add', (t) => t.add(doc as never)],
	['bulkAdd', (t) => t.bulkAdd([doc] as never)],
	['put', (t) => t.put(doc as never)],
	['bulkPut', (t) => t.bulkPut([doc] as never)],
	['bulkPut with nothing', (t) => t.bulkPut([])],
	['bulkAdd with nothing', (t) => t.bulkAdd([])],
	['update', (t) => t.update('x', {} as never)],
	['delete', (t) => t.delete('x')],
	['bulkDelete', (t) => t.bulkDelete(['x'])],
	['bulkDelete with nothing', (t) => t.bulkDelete([])],
	['where().equals().delete()', (t) => t.where('id').equals('x').delete()],
	['where().anyOf().delete()', (t) => t.where('id').anyOf(['x']).delete()],
	['where().equals().modify()', (t) => t.where('id').equals('x').modify({} as never)],
	['toCollection().delete()', (t) => t.toCollection().delete()],
	['toCollection().modify()', (t) => t.toCollection().modify({} as never)]
];

type Tables = Parameters<Parameters<typeof DatabaseService.readOnly>[0]>[0];

afterEach(() => vi.unstubAllGlobals());

describe('DatabaseService.readOnly', () => {
	for (const tableName of ['conversations', 'groups', 'messages'] as const) {
		for (const [name, write] of writes) {
			it(`refuses ${name} on ${tableName} and sends nothing`, async () => {
				const fetched = vi.fn(async () => Response.json([]));

				vi.stubGlobal('fetch', fetched);

				await expect(DatabaseService.readOnly((tables) => write(tables[tableName]))).rejects.toThrow(/ReadOnlyError/);
				expect(fetched).not.toHaveBeenCalled();
			});
		}
	}

	it('still reads', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ id: 'a' }])));

		expect(await DatabaseService.readOnly((tables) => tables.conversations.toArray())).toEqual([{ id: 'a' }]);
	});
});
