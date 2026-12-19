// A fake chat store that is enough for a whole `runAsk`: a new chat, an opened folder that behaves like the real one (set, read back, cleared), jobs, the
// guard and the shell stream. A route the test does not name answers an empty list or object, like a store with nothing in it.
import { realpathSync } from "node:fs";
import { isRecord, type JsonObject, type JsonValue } from "../../src/json.js";
import { fakeStore, type Answer, type FakeStore, type Seen } from "./fake-store.js";

export interface AskStore {
  store: FakeStore;
  /** the folder the store has open now */
  opened(): string | null;
  /** the ids of commands "running" for the chat; the test adds some, DELETE removes them */
  jobs: number[];
}

export const ALLOW = { blocked: [], canRemember: false, folder: "", folderStatus: "ok", paths: [], reason: "", verdict: "allow" };
export const DONE_LINE = `${JSON.stringify({ done: { exit_code: 0, output: "ok\n", nested: false, survivors: 0, timed_out: false } })}\n`;

export async function askStore(chatFolder: string, overrides: Record<string, Answer | ((seen: Seen) => Answer)> = {}, startOpen: string | null = null): Promise<AskStore> {
  let open: string | null = startOpen;
  const tables = new Map<string, Map<string, JsonObject>>();
  const jobs: number[] = [];
  const store = await fakeStore(
    {
      "DELETE /api/shell/jobs": (seen) => {
        const id = Number(new URL(seen.path, "http://x").searchParams.get("id"));

        jobs.splice(jobs.indexOf(id), 1);

        return { body: { status: "stopped" } };
      },
      "GET /api/shell/jobs": () => ({ body: { jobs: jobs.map((id) => ({ id })) } }),
      "GET /api/shell/mode": { body: { available: true, grants: [], headless: true, survivorReport: true } },
      "GET /api/ui-token": { body: { token: "t" } },
      "GET /api/workspace/remembered": () => ({ body: { path: open } }),
      "POST /api/chatfolder": { body: { path: chatFolder } },
      "POST /api/folderguard/check": { body: ALLOW },
      "POST /api/shell/stream": { body: null, raw: DONE_LINE },
      "POST /api/workspace": (seen) => {
        const path = typeof seen.body === "object" && seen.body !== null && !Array.isArray(seen.body) ? seen.body.path : null;

        open = typeof path === "string" ? realpathSync(path) : null;

        return { body: { path: open } };
      },
      ...overrides,
    },
    (seen) => tableAnswer(tables, seen),
  );

  return { jobs, opened: () => open, store };
}

/** The chat tables as the real store keeps them: put stores a doc by id, get returns it (or null), query filters on one field. Any other route answers an empty object (a list route, an empty list). */
function tableAnswer(tables: Map<string, Map<string, JsonObject>>, seen: Seen): Answer {
  const [path = ""] = seen.path.split("?");
  const match = /^\/api\/([a-zA-Z]+)\/(put|get|query)$/.exec(path);
  const body = seen.body !== null && isRecord(seen.body) ? seen.body : null;

  if (seen.method === "POST" && match && body !== null) {
    const rows = tables.get(match[1] ?? "") ?? new Map<string, JsonObject>();

    tables.set(match[1] ?? "", rows);

    if (match[2] === "put") {
      for (const doc of Array.isArray(body.docs) ? body.docs : []) if (isRecord(doc) && typeof doc.id === "string") rows.set(doc.id, doc);

      return { body: {} };
    }

    if (match[2] === "get") return { body: (Array.isArray(body.ids) ? body.ids : []).map((id): JsonValue => (typeof id === "string" ? (rows.get(id) ?? null) : null)) };

    const wanted = body.value;
    const field = typeof body.field === "string" ? body.field : "";

    return { body: [...rows.values()].filter((row) => (body.op === "in" && Array.isArray(wanted) ? wanted.includes(row[field] ?? null) : row[field] === wanted)) };
  }

  if (seen.method === "GET" && /^\/api\/(pins|conversations)$/.test(path)) return { body: [] };

  if (path === "/health") return { body: { build: "test" } };

  return { body: {} };
}
