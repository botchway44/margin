// search_chats (services/search-chats.service.ts): matching and formatting are the core's; the data comes from the store, narrowed to the asking chat's workspace.
import {
  parseSearchChatsParams,
  searchChatErrorText,
  searchChats,
  SearchChatsError,
  type CoreMessage,
  type SearchChatsHit,
  type SearchChatsTimeRange,
} from "@margin/agent-core";
import { asNumber, asString, isRecord, type JsonObject, type JsonValue } from "../json.js";
import { StoreClient, StoreError } from "../store-client.js";
import type { ToolOutput } from "@margin/agent-core";

/** The most hits one word search returns (the store's page limit). */
const FIND_LIMIT = 200;

/** Hits from the store's reply; a row of any other shape is dropped, never guessed at. */
export function toHits(items: JsonValue[]): SearchChatsHit[] {
  const hits: SearchChatsHit[] = [];

  for (const item of items) {
    if (!isRecord(item)) continue;

    const convId = asString(item.convId);
    const id = asString(item.id);
    const score = asNumber(item.score);

    if (convId === undefined || id === undefined || score === undefined) continue;

    if (item.kind === "message") hits.push({ convId, id, kind: "message", score });
    else if (item.kind === "chat") hits.push({ convId, id: convId, kind: "chat", score });
  }

  return hits;
}

/** The conversations that have a message in the range (the app asks the `timestamp` index the same way). */
async function activeIn(store: StoreClient, range: SearchChatsTimeRange): Promise<Set<string>> {
  const { from, to } = range;
  const rows =
    from !== undefined && to !== undefined
      ? await store.queryRows("messages", "timestamp", "between", { from, includeFrom: true, includeTo: false, to }, true)
      : from !== undefined
        ? await store.queryRows("messages", "timestamp", "gte", from, true)
        : await store.queryRows("messages", "timestamp", "lt", to ?? 0, true);

  return new Set(rows.flatMap((row: JsonObject) => asString(row.convId) ?? []));
}

export async function runSearchChats(store: StoreClient, args: JsonObject, conv: string, signal?: AbortSignal): Promise<ToolOutput> {
  try {
    signal?.throwIfAborted();

    const params = parseSearchChatsParams(args);
    const scope = await store.workspaceChats(conv, true);
    const scopeIds = scope.map((c) => c.id);
    const loader = {
      async find(words: string, convIds: string[] | null, range?: SearchChatsTimeRange): Promise<SearchChatsHit[]> {
        const query = new URLSearchParams({ limit: String(FIND_LIMIT), q: words, scope: conv });

        for (const id of convIds ?? []) query.append("conv", id);

        if (range?.from !== undefined) query.set("from", String(range.from));

        if (range?.to !== undefined) query.set("to", String(range.to));

        return toHits(await store.searchMessages(query, signal));
      },
      async messages(convIds: string[] | null, range?: SearchChatsTimeRange): Promise<CoreMessage[]> {
        signal?.throwIfAborted();

        let ids = convIds ? convIds.filter((id) => scopeIds.includes(id)) : scopeIds;

        if (range) {
          const active = await activeIn(store, range);

          ids = ids.filter((id) => active.has(id));
        }

        return ids.length ? store.messagesOf(ids, true) : [];
      },
    };
    const candidates = params.byConvIds ? scope.filter((c) => params.byConvIds?.includes(c.id)) : scope;
    const content = await searchChats(candidates, params, loader, conv);

    return { content, isError: false };
  } catch (error) {
    if (error instanceof SearchChatsError) return { content: searchChatErrorText(error.message), isError: true };

    if (error instanceof StoreError) return { content: `Error: ${error.message}`, isError: true };

    throw error;
  }
}
