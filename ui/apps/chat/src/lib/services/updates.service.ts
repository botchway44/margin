/** The Updates inbox: what scheduled jobs found or finished (chat store, updates.py). */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export interface UpdateItem {
	id: string;
	time: number;
	job: string;
	jobName: string;
	/** The run that made it; empty for an older update (the page then uses the job's latest run). */
	run?: string;
	/** The task it is about (for "Ready for your review" and "Needs your input" from the task list, which have no job). */
	task?: string;
	kind: 'report' | 'alert' | 'problem' | 'missed' | 'skipped';
	urgent: boolean;
	title: string;
	body: string;
	read: boolean;
	/** How the person dealt with an urgent update (Needs you); empty while it is open. */
	handled?: 'done' | 'opened' | null;
	/** Epoch seconds until which a "Later" update stays hidden from Needs you. */
	laterUntil?: number | null;
}

export interface UpdatesListing {
	items: UpdateItem[];
	/** how many of ALL updates are unread (not only the ones in this page) */
	unread: number;
	/** all updates the store holds that match (read or not, per `unread=1`) */
	total?: number;
	nextCursor?: string | null;
	hasMore?: boolean;
}

/** Updates in one page of the Updates page: older ones come with Load more. */
export const UPDATES_PAGE_SIZE = 20;

async function call(method: 'GET' | 'POST', path: string, body?: object): Promise<Record<string, unknown>> {
	const response = await storeFetch(`${STORE_URL}${path}`, {
		body: body ? JSON.stringify(body) : undefined,
		headers: body ? { 'content-type': 'application/json' } : undefined,
		method
	});

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as Record<string, unknown>;
}

export const listUpdates = async (cursor: string | null = null, limit = UPDATES_PAGE_SIZE) => {
	const query = new URLSearchParams({ limit: String(limit) });

	if (cursor) query.set('cursor', cursor);

	return (await call('GET', `/api/updates?${query}`)) as unknown as UpdatesListing;
};
export const markUpdatesRead = (ids: string[] | 'all', read = true) =>
	call('POST', '/api/updates/read', ids === 'all' ? { all: true, read } : { ids, read });
export const clearUpdates = (ids: string[] | 'all') => call('POST', '/api/updates/clear', ids === 'all' ? { all: true } : { ids });

/** The urgent updates still waiting for the person: the newest few and how many there are in all. */
export interface NeedsListing {
	items: UpdateItem[];
	total: number;
}

/** What Needs you shows. Null when this store has no such list (an older store) or cannot be reached, so the row is simply hidden. */
export async function listNeeds(limit = 3): Promise<NeedsListing | null> {
	try {
		const response = await storeFetch(`${STORE_URL}/api/updates/needs?limit=${limit}`);

		return response.ok ? ((await response.json()) as NeedsListing) : null;
	} catch {
		return null;
	}
}

/** Deals with one urgent update: done, opened, or later (with the epoch second it comes back). Carries the page token, like the other changes. */
export async function handleUpdate(id: string, how: 'done' | 'later' | 'opened', until?: number, retried = false): Promise<UpdateItem> {
	const response = await storeFetch(`${STORE_URL}/api/updates/${encodeURIComponent(id)}/handle`, {
		body: JSON.stringify(until === undefined ? { how } : { how, until }),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get() },
		method: 'POST'
	});

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store was restarted: it has a new page token

		return handleUpdate(id, how, until, true);
	}

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as UpdateItem;
}
