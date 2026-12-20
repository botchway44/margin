// A fake chat store that is enough for a whole `runAsk`: a new chat, an opened folder that behaves like the real one (set, read back, cleared), jobs, the
// guard and the shell stream. A route the test does not name answers an empty list or object, like a store with nothing in it.
import { realpathSync } from "node:fs";
import { fakeStore, type Answer, type FakeStore, type Seen } from "./fake-store.js";
import { HEALTH_BODY } from "./health.js";
import { Tables } from "./table-store.js";

export interface AskStore {
  store: FakeStore;
  /** the folder the store has open now */
  opened(): string | null;
  /** the ids of commands "running" for the chat; the test adds some, DELETE removes them */
  jobs: number[];
  /** the chat tables the store keeps */
  tables: Tables;
}

export const ALLOW = { blocked: [], canRemember: false, folder: "", folderStatus: "ok", paths: [], reason: "", verdict: "allow" };
export const DONE_LINE = `${JSON.stringify({ done: { exit_code: 0, output: "ok\n", nested: false, survivors: 0, timed_out: false } })}\n`;

export async function askStore(chatFolder: string, overrides: Record<string, Answer | ((seen: Seen) => Answer)> = {}, startOpen: string | null = null): Promise<AskStore> {
  let open: string | null = startOpen;
  const tables = new Tables();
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

  return { jobs, opened: () => open, store, tables };
}

/** The chat tables as the real store keeps them (helpers/table-store.ts). Any other route answers an empty object (a list route, an empty list). */
function tableAnswer(tables: Tables, seen: Seen): Answer {
  const [path = ""] = seen.path.split("?");
  const answered = tables.answer(seen);

  if (answered) return answered;

  if (seen.method === "GET" && /^\/api\/(pins|conversations)$/.test(path)) return { body: [] };

  if (path === "/health") return { body: HEALTH_BODY };

  return { body: {} };
}
