/**
 * SearchChatsService - executor for the search_chats browser tool
 *
 * Reads conversations and messages through read-only table views (DatabaseService.readOnly: every write rejects); matching and formatting live in utils/search-chats.
 *
 * The model sees only the chats of the asking chat's own workspace (owner Q3, docs/plans/workspaces.md 6.7): a chat in one project never finds, lists or reads a chat of another.
 * Every read here is narrowed to that set, and the word search is sent the asking chat's id as `scope`, so the store narrows it too.
 */

import { DatabaseService } from './database.service';
import { STORE_URL } from './remote-db';
import { describeError, StoreError } from './store-error';
import { readOk } from './store-read';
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

/** The chats of the asking chat's workspace (itself included). A chat with no workspace yet shares the pool of chats that have none, as all chats did before workspaces. */
function loadWorkspaceChats(askingId: string): Promise<DatabaseConversation[]> {
	return DatabaseService.readOnly(async ({ conversations }) => {
		const asking = await conversations.get(askingId);

		if (!asking) return [];

		return (await conversations.toArray()).filter((c) => c.workspaceId === asking.workspaceId);
	});
}

function narrow(rows: DatabaseConversation[], ids?: string[]): DatabaseConversation[] {
	return ids ? rows.filter((c) => ids.includes(c.id)) : rows;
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
async function findHits(
	words: string,
	convIds: string[] | null,
	range: SearchChatsTimeRange | undefined,
	askingId: string,
	signal?: AbortSignal
): Promise<SearchChatsHit[]> {
	const query = new URLSearchParams({ limit: String(FIND_LIMIT), q: words, scope: askingId });

	for (const id of convIds ?? []) query.append('conv', id);

	if (range?.from !== undefined) query.set('from', String(range.from));

	if (range?.to !== undefined) query.set('to', String(range.to));

	const response = await readOk(`${STORE_URL}/api/search/messages?${query}`, signal);

	return toHits(await response.json());
}

export class SearchChatsService {
	/** `currentConversationId` is hidden from results unless the model sets include_current. It also names the workspace the search may look in. */
	static async executeTool(
		args: Record<string, unknown>,
		currentConversationId?: string,
		/** the run's own signal: a stopped run stops the store request, and no read starts after it (an AbortError is thrown, as for every other tool) */
		signal?: AbortSignal
	): Promise<ToolExecutionResult> {
		try {
			signal?.throwIfAborted();

			const params = parseSearchChatsParams(args);

			// no asking chat, no workspace to look in: nothing is searched (never "every chat")
			if (!currentConversationId)
				return { content: 'Error: search_chats needs an open chat.', isError: true };

			const scope = await loadWorkspaceChats(currentConversationId);

			signal?.throwIfAborted();

			const scopeIds = scope.map((c) => c.id);
			const loader = {
				find: (words: string, convIds: string[] | null, range?: SearchChatsTimeRange) =>
					findHits(words, convIds, range, currentConversationId, signal),
				messages: (convIds: string[] | null, range?: SearchChatsTimeRange) => {
					signal?.throwIfAborted();

					return loadMessages(convIds ? convIds.filter((id) => scopeIds.includes(id)) : scopeIds, range);
				}
			};
			const content = await searchChats(
				narrow(scope, params.byConvIds),
				params,
				loader,
				currentConversationId
			);

			return { content, isError: false };
		} catch (err) {
			if (err instanceof SearchChatsError)
				return { content: searchChatErrorText(err.message), isError: true };

			if (err instanceof StoreError)
				return { content: `Error: ${describeError(err)}`, isError: true };

			throw err;
		}
	}
}
