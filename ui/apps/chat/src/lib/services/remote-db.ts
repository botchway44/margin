/**
 * RemoteDatabase - the small slice of the Dexie API that DatabaseService uses, backed by the
 * local chatstore server (SQLite on disk) instead of the browser's IndexedDB.
 *
 * Why a look-alike and not a rewrite: DatabaseService holds ~900 lines of tree logic (branching,
 * reparenting, cascading deletes). Keeping its calls unchanged keeps that logic untouched.
 *
 * Difference from Dexie: transaction() runs its callback but is NOT atomic across calls. Each
 * request is atomic on the server. One person using one UI does not hit the gap; if that
 * changes, add a server-side batch endpoint.
 */
import type { Page } from '#lib/utils/infinite-list.svelte.ts';
import { storeFailure } from './store-error';
import { sendAs, type StoreAccess } from './store-read';

export const STORE_URL: string =
	(import.meta.env.VITE_STORE_URL as string | undefined) ?? 'http://127.0.0.1:8124';

type Doc = { id: string };
type Operator = 'eq' | 'in' | 'gte' | 'lt' | 'between';

async function post<R>(table: string, action: string, body: object, access: StoreAccess): Promise<R> {
	const response = await sendAs(access, `${STORE_URL}/api/${table}/${action}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (response.status === 409) throw new Error('ConstraintError: id already exists');
	if (!response.ok) {
		throw await storeFailure(response);
	}
	return (await response.json()) as R;
}

async function list<T>(table: string, access: StoreAccess, order?: string): Promise<T[]> {
	const query = order ? `?order=${encodeURIComponent(order)}` : '';
	const response = await sendAs(access, `${STORE_URL}/api/${table}${query}`);
	if (!response.ok) throw await storeFailure(response);
	return (await response.json()) as T[];
}

/** What a page of a table is asked with. The store clamps `limit` to its own maximum. */
export interface PageOptions {
	cursor?: string | null;
	limit: number;
	order?: string;
	/** keep only pinned chats, or only chats in a group */
	only?: 'pinned' | 'grouped';
	archived?: boolean;
	/** false: leave out the chats a scheduled run made */
	runs?: boolean;
	/** chat names containing this text (a search) */
	q?: string;
	/** 'name': `q` matches the name alone, not the words inside the chats (the search dialog asks for those from the word index) */
	scope?: 'name';
}

async function pageOf<T>(table: string, options: PageOptions, access: StoreAccess): Promise<Page<T>> {
	const query = new URLSearchParams({ desc: '1', limit: String(options.limit) });

	if (options.order) query.set('order', options.order);
	if (options.cursor) query.set('cursor', options.cursor);
	if (options.only) query.set('only', options.only);
	if (options.archived !== undefined) query.set('archived', options.archived ? '1' : '0');
	if (options.runs !== undefined) query.set('runs', options.runs ? '1' : '0');
	if (options.q) query.set('q', options.q);
	if (options.scope) query.set('scope', options.scope);

	const response = await sendAs(access, `${STORE_URL}/api/${table}?${query}`);

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as Page<T>;
}

/** The tail of each row's update chain, by table and id. An entry is removed once its chain is idle. */
const rowChains = new Map<string, Promise<void>>();

function enqueueRowUpdate<R>(key: string, run: () => Promise<R>): Promise<R> {
	const previous = rowChains.get(key) ?? Promise.resolve();
	const result = previous.then(run);
	// the chain only waits for settling, so a rejection never blocks the next update (the caller gets it from `result`)
	const tail: Promise<void> = result.then(
		() => undefined,
		() => undefined
	);
	rowChains.set(key, tail);
	void tail.then(() => {
		if (rowChains.get(key) === tail) rowChains.delete(key);
	});
	return result;
}

/** A lazy result set. Mirrors the parts of Dexie's Collection the UI calls. */
class Collection<T extends Doc> {
	constructor(
		private readonly table: Table<T>,
		private readonly load: () => Promise<T[]>,
		private readonly bulkDelete: (() => Promise<void>) | null = null
	) {}

	toArray(): Promise<T[]> {
		return this.load();
	}

	async each(visit: (row: T) => void): Promise<void> {
		for (const row of await this.load()) visit(row);
	}

	async first(): Promise<T | undefined> {
		return (await this.load())[0];
	}

	async count(): Promise<number> {
		return (await this.load()).length;
	}

	async sortBy(field: keyof T & string): Promise<T[]> {
		const rows = await this.load();
		return rows.sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0));
	}

	reverse(): Collection<T> {
		return new Collection(this.table, async () => (await this.load()).reverse());
	}

	filter(keep: (row: T) => boolean): Collection<T> {
		return new Collection(this.table, async () => (await this.load()).filter(keep));
	}

	async delete(): Promise<number> {
		this.table.assertWritable();

		if (this.bulkDelete) {
			await this.bulkDelete();
			return 0;
		}
		const rows = await this.load();
		await this.table.bulkDelete(rows.map((r) => r.id));
		return rows.length;
	}

	/** Change each row in place (function) or merge fields into it (object), then save them. */
	modify(change: (row: T) => void): Promise<number>;
	modify(change: Partial<T>): Promise<number>;
	async modify(change: ((row: T) => void) | Partial<T>): Promise<number> {
		this.table.assertWritable();

		const rows = await this.load();
		for (const row of rows) {
			if (typeof change === 'function') change(row);
			else Object.assign(row, change);
		}
		await this.table.bulkPut(rows);
		return rows.length;
	}
}

class WhereClause<T extends Doc> {
	constructor(
		private readonly table: Table<T>,
		private readonly field: string
	) {}

	private by(op: Operator, value: unknown): Collection<T> {
		const body = { field: this.field, op, value };
		return new Collection(
			this.table,
			() => post<T[]>(this.table.name, 'query', body, this.table.access),
			async () => {
				this.table.assertWritable();
				await post(this.table.name, 'delete-where', body, this.table.access);
			}
		);
	}

	equals(value: unknown): Collection<T> {
		return this.by('eq', value);
	}

	anyOf(values: unknown[]): Collection<T> {
		return this.by('in', values);
	}

	aboveOrEqual(value: unknown): Collection<T> {
		return this.by('gte', value);
	}

	below(value: unknown): Collection<T> {
		return this.by('lt', value);
	}

	between(from: unknown, to: unknown, includeFrom = true, includeTo = false): Collection<T> {
		return this.by('between', { from, to, includeFrom, includeTo });
	}
}

export class Table<T extends Doc> {
	constructor(
		readonly name: string,
		private readonly writable = true
	) {}

	/** The same table with every write refused: what DatabaseService.readOnly hands out (Dexie's 'r' transaction did this). */
	readOnly(): Table<T> {
		return new Table<T>(this.name, false);
	}

	/** What the store is told about this table's requests: a read-only view reads on the read channel (store-read.ts). */
	get access(): StoreAccess {
		return this.writable ? 'full' : 'read';
	}

	assertWritable(): void {
		if (!this.writable) throw new Error(`ReadOnlyError: ${this.name} cannot be written in a read-only transaction`);
	}

	async get(id: string): Promise<T | undefined> {
		return (await this.bulkGet([id]))[0];
	}

	async bulkGet(ids: string[]): Promise<(T | undefined)[]> {
		if (ids.length === 0) return [];
		const rows = await post<(T | null)[]>(this.name, 'get', { ids }, this.access);
		return rows.map((row) => row ?? undefined);
	}

	async add(doc: T): Promise<string> {
		this.assertWritable();
		await post(this.name, 'add', { docs: [doc] }, this.access);
		return doc.id;
	}

	async bulkAdd(docs: T[]): Promise<void> {
		this.assertWritable();
		if (docs.length) await post(this.name, 'add', { docs }, this.access);
	}

	async put(doc: T): Promise<string> {
		this.assertWritable();
		await post(this.name, 'put', { docs: [doc] }, this.access);
		return doc.id;
	}

	async bulkPut(docs: T[]): Promise<void> {
		this.assertWritable();
		if (docs.length) await post(this.name, 'put', { docs }, this.access);
	}

	/**
	 * Merge fields into an existing row. A value of undefined removes the field, like Dexie. Returns 1 if the row existed.
	 *
	 * Read-modify-write is not atomic on the server, so two updates to one row that overlap would each read the same old
	 * row, and the slower write would land last and undo the other (a reply saved as '' after its model name was recorded).
	 * So updates to the SAME row run one after another; different rows stay parallel. A failed update rejects for its own
	 * caller only: the next one still runs.
	 */
	async update(id: string, changes: Partial<T>): Promise<number> {
		this.assertWritable();
		return enqueueRowUpdate(`${this.name}\u0000${id}`, () => this.updateNow(id, changes));
	}

	private async updateNow(id: string, changes: Partial<T>): Promise<number> {
		const row = await this.get(id);
		if (!row) return 0;
		for (const [key, value] of Object.entries(changes)) {
			if (value === undefined) delete (row as Record<string, unknown>)[key];
			else (row as Record<string, unknown>)[key] = value;
		}
		await this.put(row);
		return 1;
	}

	async delete(id: string): Promise<void> {
		this.assertWritable();
		await post(this.name, 'delete', { ids: [id] }, this.access);
	}

	async bulkDelete(ids: string[]): Promise<void> {
		this.assertWritable();
		if (ids.length) await post(this.name, 'delete', { ids }, this.access);
	}

	toArray(): Promise<T[]> {
		return list<T>(this.name, this.access);
	}

	/** One page, newest first, from the store's keyset paging. */
	page(options: PageOptions): Promise<Page<T>> {
		return pageOf<T>(this.name, options, this.access);
	}

	toCollection(): Collection<T> {
		return new Collection(this, () => list<T>(this.name, this.access));
	}

	orderBy(field: string): Collection<T> {
		return new Collection(this, () => list<T>(this.name, this.access, field));
	}

	where(field: string): WhereClause<T> {
		return new WhereClause(this, field);
	}

	filter(keep: (row: T) => boolean): Collection<T> {
		return new Collection(this, () => this.toArray()).filter(keep);
	}
}

export class RemoteDatabase<Tables extends Record<string, Doc>> {
	readonly tables: { [K in keyof Tables]: Table<Tables[K]> };

	constructor(names: { [K in keyof Tables]: string }) {
		this.tables = Object.fromEntries(
			Object.entries(names).map(([key, name]) => [key, new Table(name as string)])
		) as { [K in keyof Tables]: Table<Tables[K]> };
	}

	/** Runs `fn`. The mode and table list are accepted only to keep Dexie-shaped call sites unchanged. */
	transaction<R>(_mode: 'r' | 'rw', _tables: unknown, fn: () => Promise<R> | R): Promise<R> {
		return Promise.resolve().then(fn);
	}
}
