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
	kind: 'report' | 'alert' | 'problem' | 'missed' | 'skipped';
	urgent: boolean;
	title: string;
	body: string;
	read: boolean;
}

export interface UpdatesListing {
	items: UpdateItem[];
	unread: number;
}

async function call(method: 'GET' | 'POST', path: string, body?: object): Promise<Record<string, unknown>> {
	const response = await storeFetch(`${STORE_URL}${path}`, {
		body: body ? JSON.stringify(body) : undefined,
		headers: body ? { 'content-type': 'application/json' } : undefined,
		method
	});

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as Record<string, unknown>;
}

export const listUpdates = async () => (await call('GET', '/api/updates')) as unknown as UpdatesListing;
export const markUpdatesRead = (ids: string[] | 'all', read = true) =>
	call('POST', '/api/updates/read', ids === 'all' ? { all: true, read } : { ids, read });
export const clearUpdates = (ids: string[] | 'all') => call('POST', '/api/updates/clear', ids === 'all' ? { all: true } : { ids });
