// `--workspace NAME` on `ask` and `ingest`: the project a NEW chat is made in. The same project for every call with the same name (a feed is many
// `ingest` calls), so the chats of one question share one project and `search_chats` finds across them (seed.ts does the same per file).
import { asString, isRecord } from "./json.js";
import type { StoreClient } from "./store-client.js";

/** The id of the visible project called `name` (`GET /api/workspaces`), made with `createProject` when there is none. */
export async function ensureProject(store: StoreClient, name: string): Promise<string> {
  const body = await store.call("/api/workspaces");
  const listed = isRecord(body) && Array.isArray(body.workspaces) ? body.workspaces.filter(isRecord) : [];
  const found = listed.find((row) => asString(row.name) === name);
  const id = found ? asString(found.id) : undefined;

  return id ?? (await store.createProject(name));
}
