/** The Updates inbox: what scheduled jobs found or finished (chat store, updates.py). */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';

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
