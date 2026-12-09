/**
 * ConversationContentSearch - the search dialog's message search
 *
 * Asks the chat store, which keeps a ranked word index (SQLite FTS5, store/src/chatstore/fts_chats.py): the best chats
 * first, one row per chat, with the matched words marked in a snippet. Nothing is read into the page and nothing is
 * scanned here, so the answer takes the same time with five chats or five thousand. Scheduled-run chats are left out,
 * as everywhere in the lists.
 */

import { DatabaseService } from './database.service';
import { STORE_URL } from './remote-db';
import { storeOk } from './store-error';
import type { DatabaseConversation } from '#lib/types/database.js';
import { type ConversationSearchSnippet, parseMarkedSnippet } from '#lib/utils/conversation-search.ts';

export interface ConversationContentMatch {
	conversation: DatabaseConversation;
	messageId: string;
	snippet: ConversationSearchSnippet;
}

interface Hit {
	convId: string;
	id: string;
	snippet: string;
}

interface Reply {
	hasMore: boolean;
	hits: Hit[];
	nextCursor: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** The store's reply; a row of any other shape is dropped, never guessed at */
function toReply(body: unknown): Reply {
	const items = isRecord(body) && Array.isArray(body.items) ? body.items : [];
	const hits: Hit[] = [];

	for (const item of items) {
		if (!isRecord(item)) continue;

		const { convId, id, snippet } = item;

		if (typeof convId === 'string' && typeof id === 'string' && typeof snippet === 'string') {
			hits.push({ convId, id, snippet });
		}
	}

	return {
		hasMore: isRecord(body) && body.hasMore === true,
		hits,
		nextCursor: isRecord(body) && typeof body.nextCursor === 'string' ? body.nextCursor : null
	};
}

/** Pages read in one `more()` call at most, when most of what the store finds is a chat the list leaves out */
const MAX_PAGES_PER_CALL = 5;

/**
 * The chats whose messages hold the words, best first. `more(limit)` returns the next `limit` or so and remembers its
 * place, so the end of the section can ask for the next page.
 */
export class ConversationContentSearch {
	/** the store has no more to give */
	done = false;
	private cursor: string | null = null;
	private readonly seen = new Set<string>();

	constructor(private readonly words: string) {}

	async more(limit: number, isCurrent: () => boolean = () => true): Promise<ConversationContentMatch[]> {
		const found: ConversationContentMatch[] = [];

		for (let page = 0; page < MAX_PAGES_PER_CALL && found.length < limit && !this.done && isCurrent(); page++) {
			const query = new URLSearchParams({ group: 'chat', hl: '1', kind: 'message', limit: String(limit), q: this.words });

			if (this.cursor) query.set('cursor', this.cursor);

			const reply = toReply(await (await storeOk(`${STORE_URL}/api/search/messages?${query}`)).json());

			if (!isCurrent()) return [];

			this.cursor = reply.nextCursor;
			this.done = !reply.hasMore || reply.nextCursor === null;

			const fresh = reply.hits.filter((hit) => !this.seen.has(hit.convId));
			const rows = await DatabaseService.readOnly(({ conversations }) => conversations.bulkGet(fresh.map((hit) => hit.convId)));

			fresh.forEach((hit, index) => {
				const conversation = rows[index];

				this.seen.add(hit.convId);

				if (!conversation || conversation.scheduledRun) return;

				found.push({ conversation, messageId: hit.id, snippet: parseMarkedSnippet(hit.snippet) });
			});
		}

		return found;
	}
}
