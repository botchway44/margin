/**
 * Where a chat's downloaded files came from (GET /api/chats/<id>/browser-downloads), read when a file of a download is read, so the fence label can name the site
 * (utils/download-fence.ts). A store that cannot answer gives no host: the label says "an unknown site" and the file is fenced all the same.
 */
import { STORE_URL } from './remote-db';

interface Listing {
	count?: number;
	files?: Record<string, { host?: unknown }>;
}

/**
 * The hosts of the downloads a read touched: the one file named by `path`, or every download of the chat when `path` is the folder (a search) or empty. NULL when the store could
 * not answer (the caller then fences anyway: a failed lookup must never be a reason to show a stranger's text unfenced). A chat that has downloads but no readable source rows
 * answers `['']`: "there are downloads, from nobody we know".
 */
export async function downloadHosts(conversationId: string | undefined, path: string, signal?: AbortSignal): Promise<string[] | null> {
	if (!conversationId) return [];

	try {
		const response = await fetch(`${STORE_URL}/api/chats/${encodeURIComponent(conversationId)}/browser-downloads`, { signal });

		if (!response.ok) return null;

		const listing: Listing = await response.json();
		const entries = Object.entries(listing.files ?? {});
		const name = path.split('/').filter(Boolean).pop() ?? '';
		const one = entries.find(([n]) => n.toLowerCase() === name.toLowerCase());
		const hosts = (one ? [one] : entries).flatMap(([, row]) => (typeof row.host === 'string' ? [row.host] : []));

		return hosts.length === 0 && (listing.count ?? 0) > 0 ? [''] : hosts;
	} catch {
		return null;
	}
}
