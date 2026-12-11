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
import { storeFailure } from './store-error';
import { sendAs, type StoreAccess } from './store-read';
import type { Page } from '#lib/utils/infinite-list.svelte.ts';

export const STORE_URL: string =
	(import.meta.env.VITE_STORE_URL as string | undefined) ?? 'http://127.0.0.1:8124';

type Doc = { id: string };
type Operator = 'eq' | 'in' | 'gte' | 'lt' | 'between';

async function post<R>(table: string, action: string, body: object, access: StoreAccess): Promise<R> {
	const response = await sendAs(access, `${STORE_URL}/api/${table}/${action}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json' },
		method: 'POST'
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

/** A lazy result set. Mirrors the parts of Dexie's Collection the UI calls. */
class Collection<T extends Doc> {
	constructor(
		private readonly table: Table<T>,
		private readonly load: () => Promise<T[]>,
		private readonly bulkDelete: (() => Promise<void>) | null = null
	) {}

	async count(): Promise<number> {
		return (await this.load()).length;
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

	async each(visit: (row: T) => void): Promise<void> {
		for (const row of await this.load()) visit(row);
	}

	filter(keep: (row: T) => boolean): Collection<T> {
		return new Collection(this.table, async () => (await this.load()).filter(keep));
	}

	async first(): Promise<T | undefined> {
		return (await this.load())[0];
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

	reverse(): Collection<T> {
		return new Collection(this.table, async () => (await this.load()).reverse());
	}
	async sortBy(field: keyof T & string): Promise<T[]> {
		const rows = await this.load();

		return rows.sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0));
	}
	toArray(): Promise<T[]> {
		return this.load();
	}
}

class WhereClause<T extends Doc> {
	aboveOrEqual(value: unknown): Collection<T> {
		return this.by('gte', value);
	}

	anyOf(values: unknown[]): Collection<T> {
		return this.by('in', values);
	}

	below(value: unknown): Collection<T> {
		return this.by('lt', value);
	}

	between(from: unknown, to: unknown, includeFrom = true, includeTo = false): Collection<T> {
		return this.by('between', { from, includeFrom, includeTo, to });
	}

	constructor(
		private readonly table: Table<T>,
		private readonly field: string
	) {}

	equals(value: unknown): Collection<T> {
		return this.by('eq', value);
	}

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
}

export class Table<T extends Doc> {
	/** What the store is told about this table's requests: a read-only view reads on the read channel (store-read.ts). */
	get access(): StoreAccess {
		return this.writable ? 'full' : 'read';
	}

	async add(doc: T): Promise<string> {
		this.assertWritable();
		await post(this.name, 'add', { docs: [doc] }, this.access);

		return doc.id;
	}

	assertWritable(): void {
		if (!this.writable) throw new Error(`ReadOnlyError: ${this.name} cannot be written in a read-only transaction`);
	}

	async bulkAdd(docs: T[]): Promise<void> {
		this.assertWritable();

		if (docs.length) await post(this.name, 'add', { docs }, this.access);
	}

	async bulkDelete(ids: string[]): Promise<void> {
		this.assertWritable();

		if (ids.length) await post(this.name, 'delete', { ids }, this.access);
	}

	async bulkGet(ids: string[]): Promise<(T | undefined)[]> {
		if (ids.length === 0) return [];

		const rows = await post<(T | null)[]>(this.name, 'get', { ids }, this.access);

		return rows.map((row) => row ?? undefined);
	}

	async bulkPut(docs: T[]): Promise<void> {
		this.assertWritable();

		if (docs.length) await post(this.name, 'put', { docs }, this.access);
	}

	constructor(
		readonly name: string,
		private readonly writable = true
	) {}

	async delete(id: string): Promise<void> {
		this.assertWritable();
		await post(this.name, 'delete', { ids: [id] }, this.access);
	}

	filter(keep: (row: T) => boolean): Collection<T> {
		return new Collection(this, () => this.toArray()).filter(keep);
	}

	async get(id: string): Promise<T | undefined> {
		return (await this.bulkGet([id]))[0];
	}

	orderBy(field: string): Collection<T> {
		return new Collection(this, () => list<T>(this.name, this.access, field));
	}

	/** One page, newest first, from the store's keyset paging. */
	page(options: PageOptions): Promise<Page<T>> {
		return pageOf<T>(this.name, options, this.access);
	}

	async put(doc: T): Promise<string> {
		this.assertWritable();
		await post(this.name, 'put', { docs: [doc] }, this.access);

		return doc.id;
	}

	/** The same table with every write refused: what DatabaseService.readOnly hands out (Dexie's 'r' transaction did this). */
	readOnly(): Table<T> {
		return new Table<T>(this.name, false);
	}

	toArray(): Promise<T[]> {
		return list<T>(this.name, this.access);
	}

	toCollection(): Collection<T> {
		return new Collection(this, () => list<T>(this.name, this.access));
	}

	/** Merge fields into an existing row. A value of undefined removes the field, like Dexie. Returns 1 if the row existed. */
	async update(id: string, changes: Partial<T>): Promise<number> {
		this.assertWritable();
		const row = await this.get(id);

		if (!row) return 0;

		for (const [key, value] of Object.entries(changes)) {
			if (value === undefined) delete (row as Record<string, unknown>)[key];
			else (row as Record<string, unknown>)[key] = value;
		}
		await this.put(row);

		return 1;
	}

	where(field: string): WhereClause<T> {
		return new WhereClause(this, field);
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
