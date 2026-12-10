/**
 * A long chat is read a page at a time along its CURRENT branch (store `chat_path.py`, C-106): the newest page when a chat
 * opens, older pages by cursor, and `through` to reach one message (a pin's "go to message", a search jump).
 */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';

export const CHAT_PAGE_SIZE = 50;

/** What the store knows of a message's siblings (the other answers to the same parent): the LEAF of each branch, so a switch lands at its end. */
export interface PathSiblings {
	siblingIds: string[];
	currentIndex: number;
	total: number;
}

export interface PathPage {
	/** oldest first, the order the chat shows */
	items: DatabaseMessage[];
	/** opaque: the next older stretch of the branch */
	nextCursor: string | null;
	hasMore: boolean;
	/** where the walk started: the chat's current leaf */
	leaf: string | null;
	/** only the messages that HAVE siblings */
	siblings: Record<string, PathSiblings>;
	/** the chat's system prompt, on the first page only (it sits above the page) */
	system: DatabaseMessage | null;
}

export interface PathRequest {
	limit?: number;
	cursor?: string | null;
	/** keep reading older until this message is in the answer */
	through?: string | null;
}

export type PathFetcher = (convId: string, request: PathRequest) => Promise<PathPage>;

export const fetchPathPage: PathFetcher = async (convId, request) => {
	const query = new URLSearchParams({ limit: String(request.limit ?? CHAT_PAGE_SIZE) });

	if (request.cursor) query.set('cursor', request.cursor);

	if (request.through) query.set('through', request.through);

	const response = await storeFetch(
		`${STORE_URL}/api/conversations/${encodeURIComponent(convId)}/messages?${query}`
	);

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as PathPage;
};
