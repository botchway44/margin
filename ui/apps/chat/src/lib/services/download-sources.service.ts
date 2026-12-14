/**
 * Where a chat's downloaded files came from (GET /api/chats/<id>/browser-downloads), read when a file of a download is read, so the fence label can name the site
 * (utils/download-fence.ts). A store that cannot answer gives no host: the label says "an unknown site" and the file is fenced all the same.
 */
import { STORE_URL } from './remote-db';

interface Listing {
	files?: Record<string, { host?: unknown }>;
}

/** The hosts of the downloads a read touched: the one file named by `path`, or every download of the chat when `path` is the folder (a search). */
export async function downloadHosts(conversationId: string | undefined, path: string, signal?: AbortSignal): Promise<string[]> {
	if (!conversationId) return [];

	try {
		const response = await fetch(`${STORE_URL}/api/chats/${encodeURIComponent(conversationId)}/browser-downloads`, { signal });

		if (!response.ok) return [];

		const listing: Listing = await response.json();
		const entries = Object.entries(listing.files ?? {});
		const name = path.split('/').filter(Boolean).pop() ?? '';
		const one = entries.find(([n]) => n.toLowerCase() === name.toLowerCase());
		const chosen = one ? [one] : entries;

		return chosen.flatMap(([, row]) => (typeof row.host === 'string' ? [row.host] : []));
	} catch {
		return [];
	}
}
