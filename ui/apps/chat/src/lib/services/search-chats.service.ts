/**
 * SearchChatsService - executor for the search_chats browser tool
 *
 * Reads conversations and messages through read-only table views (DatabaseService.readOnly: every write rejects); matching and formatting live in utils/search-chats.
 */

import { DatabaseService } from './database.service';
import { STORE_URL } from './remote-db';
import { describeError, StoreError, storeOk } from './store-error';
import type { DatabaseConversation, DatabaseMessage } from '#lib/types/database.js';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import {
	parseSearchChatsParams,
	searchChatErrorText,
	searchChats,
	SearchChatsError,
	type SearchChatsHit,
	type SearchChatsTimeRange
} from '#lib/utils/search-chats.ts';

function loadConversations(ids?: string[]): Promise<DatabaseConversation[]> {
	return DatabaseService.readOnly(async ({ conversations }) => {
		if (!ids) return conversations.toArray();

		const found = await conversations.bulkGet(ids);

		return found.filter((c): c is DatabaseConversation => !!c);
	});
}

/** Attachment payloads (base64 media, file text) are dropped as rows stream in, only their names are kept */
function withoutPayloads({ extra, ...message }: DatabaseMessage): DatabaseMessage {
	return {
		...message,
		extra: extra?.map(({ name, type }) => ({ name, type })) as DatabaseMessage['extra']
	};
}

/** One transaction, so the range lookup and the read see the same data */
function loadMessages(
	convIds: string[] | null,
	range?: SearchChatsTimeRange
): Promise<DatabaseMessage[]> {
	return DatabaseService.readOnly(async ({ messages }) => {
		let ids = convIds;

		if (range) {
			const { from, to } = range;
			const index = messages.where('timestamp');
			const inRange =
				from !== undefined && to !== undefined
					? index.between(from, to, true, false)
					: from !== undefined
						? index.aboveOrEqual(from)
						: index.below(to);
			const active = new Set<string>();

			await inRange.each((m) => active.add(m.convId));
			ids = ids ? ids.filter((id) => active.has(id)) : [...active];
		}

		const rows: DatabaseMessage[] = [];

		await (ids ? messages.where('convId').anyOf(ids) : messages.toCollection()).each((m) =>
			rows.push(withoutPayloads(m))
		);

		return rows;
	});
}

/** The most hits one word search returns (the store's page limit). The model narrows a broad search instead of paging. */
const FIND_LIMIT = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** Hits from the store's reply; a row of any other shape is dropped, never guessed at */
function toHits(reply: unknown): SearchChatsHit[] {
	const items = isRecord(reply) && Array.isArray(reply.items) ? reply.items : [];
	const hits: SearchChatsHit[] = [];

	for (const item of items) {
		if (!isRecord(item)) continue;

		const { convId, id, kind, score } = item;

		if (typeof convId !== 'string' || typeof id !== 'string' || typeof score !== 'number') continue;

		if (kind === 'message') hits.push({ convId, id, kind, score });
		else if (kind === 'chat') hits.push({ convId, id: convId, kind, score });
	}

	return hits;
}

/** Ranked word search in the store (SQLite FTS5): nothing is read into the page and nothing is scanned on the main thread */
async function findHits(words: string, convIds: string[] | null, range?: SearchChatsTimeRange): Promise<SearchChatsHit[]> {
	const query = new URLSearchParams({ limit: String(FIND_LIMIT), q: words });

	for (const id of convIds ?? []) query.append('conv', id);

	if (range?.from !== undefined) query.set('from', String(range.from));

	if (range?.to !== undefined) query.set('to', String(range.to));

	const response = await storeOk(`${STORE_URL}/api/search/messages?${query}`);

	return toHits(await response.json());
}

const loader = { find: findHits, messages: loadMessages };

export class SearchChatsService {
	/** `currentConversationId` is hidden from results unless the model sets include_current */
	static async executeTool(
		args: Record<string, unknown>,
		currentConversationId?: string
	): Promise<ToolExecutionResult> {
		try {
			const params = parseSearchChatsParams(args);
			const conversations = await loadConversations(params.byConvIds);
			const content = await searchChats(conversations, params, loader, currentConversationId);

			return { content, isError: false };
		} catch (err) {
			if (err instanceof SearchChatsError)
				return { content: searchChatErrorText(err.message), isError: true };

			if (err instanceof StoreError) return { content: `Error: ${describeError(err)}`, isError: true };

			throw err;
		}
	}
}
