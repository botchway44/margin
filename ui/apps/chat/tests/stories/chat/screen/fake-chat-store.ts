/**
 * An in-memory stand-in for the chat store (the SQLite server), for stories that run without it.
 * It answers the same requests as store/src/chatstore/server.py, with the same rules:
 * `add` refuses an id that exists (409), `between` is half-open unless told otherwise.
 */

type Doc = { id: string } & Record<string, unknown>;

function valueOf(doc: Doc, field: string): unknown {
	return doc[field];
}

function isOrdered(value: unknown): value is string | number {
	return typeof value === 'string' || typeof value === 'number';
}

function compare(a: unknown, b: unknown): number {
	if (!isOrdered(a) || !isOrdered(b)) return 0;
	return a > b ? 1 : a < b ? -1 : 0;
}

function matches(doc: Doc, field: string, op: string, value: unknown): boolean {
	const own = valueOf(doc, field);
	if (op === 'eq') return own === value;
	if (op === 'gte') return compare(own, value) >= 0;
	if (op === 'lt') return isOrdered(own) && compare(own, value) < 0;
	if (op === 'in') return Array.isArray(value) && value.includes(own);
	if (op === 'between' && typeof value === 'object' && value !== null) {
		const range = value as { from: unknown; to: unknown; includeFrom?: boolean; includeTo?: boolean };
		const low = compare(own, range.from);
		const high = compare(own, range.to);
		return (range.includeFrom === false ? low > 0 : low >= 0) && (range.includeTo ? high <= 0 : high < 0);
	}
	return false;
}

const reply = (body: object, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export class FakeChatStore {
	private readonly tables = new Map<string, Map<string, Doc>>();

	private table(name: string): Map<string, Doc> {
		let rows = this.tables.get(name);
		if (!rows) {
			rows = new Map();
			this.tables.set(name, rows);
		}
		return rows;
	}

	/**
	 * One page of a table: the store's rules (store/src/chatstore/db.py `page`), with the cursor being the count already shown
	 * (a fake never has rows move between two pages).
	 */
	private page(name: string, all: Doc[], query: URLSearchParams): { items: Doc[]; nextCursor: string | null; hasMore: boolean } {
		const order = query.get('order') ?? (name === 'conversations' ? 'lastModified' : 'id');
		const only = query.get('only');
		const text = query.get('q')?.toLowerCase();
		let found = all.filter((doc) => {
			if (only === 'pinned' && doc.pinned !== true) return false;
			if (only === 'grouped' && (doc.groupId === undefined || doc.groupId === null)) return false;
			if (query.get('archived') === '0' && doc.archived === true) return false;
			if (query.get('runs') === '0' && doc.scheduledRun) return false;
			if (text && !String(doc.name ?? '').toLowerCase().includes(text)) return false;

			return true;
		});
		const sign = query.get('desc') === '0' ? 1 : -1;

		found = found.sort((a, b) => sign * (compare(a[order] ?? 0, b[order] ?? 0) || compare(a.id, b.id)));

		const start = Number(query.get('cursor') ?? 0) || 0;
		const size = Math.min(Number(query.get('limit') ?? 50) || 50, 200);
		const hasMore = start + size < found.length;

		return { hasMore, items: found.slice(start, start + size), nextCursor: hasMore ? String(start + size) : null };
	}

	/** Returns a response for a /api/<table>[/action] request, or null if the URL is not a table call. */
	handle(url: string, init?: RequestInit): Response | null {
		const path = new URL(url, 'http://store.invalid').pathname.split('/').filter(Boolean);
		if (path[0] !== 'api' || path.length < 2 || path.length > 3) return null;
		const [, name, action] = path;
		if (!['conversations', 'messages', 'groups'].includes(name)) return null;
		const rows = this.table(name);

		if (!action) {
			const query = new URL(url, 'http://store.invalid').searchParams;
			const order = query.get('order');

			// a page (the app always asks for one): newest first by (order, id), like the store's pager
			if (query.has('limit') || query.has('cursor')) return reply(this.page(name, [...rows.values()], query));

			const all = [...rows.values()];
			return reply(order ? all.sort((a, b) => compare(a[order], b[order])) : all);
		}

		const body = JSON.parse(String(init?.body ?? '{}')) as {
			docs?: Doc[];
			ids?: string[];
			field?: string;
			op?: string;
			value?: unknown;
			sort?: string;
		};
		if (action === 'get') return reply((body.ids ?? []).map((id) => rows.get(id) ?? null));
		if (action === 'put') {
			for (const doc of body.docs ?? []) rows.set(doc.id, structuredClone(doc));
			return reply({});
		}
		if (action === 'add') {
			if ((body.docs ?? []).some((doc) => rows.has(doc.id))) return reply({}, 409);
			for (const doc of body.docs ?? []) rows.set(doc.id, structuredClone(doc));
			return reply({});
		}
		if (action === 'delete') {
			for (const id of body.ids ?? []) rows.delete(id);
			return reply({});
		}
		if (action === 'query' || action === 'delete-where') {
			const found = [...rows.values()].filter((doc) =>
				matches(doc, String(body.field), String(body.op), body.value)
			);
			if (action === 'delete-where') {
				for (const doc of found) rows.delete(doc.id);
				return reply({ deleted: found.length });
			}
			const sort = body.sort;
			return reply(sort ? found.sort((a, b) => compare(a[sort], b[sort])) : found);
		}
		return reply({ error: `unknown action: ${action}` }, 404);
	}
}
