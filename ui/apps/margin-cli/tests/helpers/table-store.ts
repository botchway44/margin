// The chat tables the way the real store keeps them, in memory: get, put, add (insert only), delete, query on one field, and patch (set, unset, append, remove, expect).
// `old` makes the store answer "unknown action: patch" like one started before the row patch.
import { isRecord, type JsonObject, type JsonValue } from "../../src/json.js";
import type { Answer, Seen } from "./fake-store.js";

export class Tables {
  readonly rows = new Map<string, Map<string, JsonObject>>();
  old = false;
  /** called with the table and ops just before a patch is applied: lets a test play "the app moved the chat on" or "the chat was deleted" */
  beforePatch: ((table: string, ops: JsonObject[]) => void) | null = null;
  /** answers instead of the table for a request the test wants to fail (a 500 on one table's patch, say) */
  fail: ((table: string, action: string) => Answer | null) | null = null;
  /** like `fail`, but the request is carried out first: the store committed and then answered badly (a dropped connection, an error after the commit) */
  failAfter: ((table: string, action: string) => Answer | null) | null = null;

  table(name: string): Map<string, JsonObject> {
    const found = this.rows.get(name) ?? new Map<string, JsonObject>();

    this.rows.set(name, found);

    return found;
  }

  row(name: string, id: string): JsonObject | undefined {
    return this.table(name).get(id);
  }

  put(name: string, doc: JsonObject): void {
    this.table(name).set(String(doc.id), structuredClone(doc));
  }

  /** Answers a table request, or null when the request is not one. */
  answer(seen: Seen): Answer | null {
    const done = this.carryOut(seen);
    const [path = ""] = seen.path.split("?");
    const match = /^\/api\/([a-zA-Z]+)\/([a-z-]+)$/.exec(path);

    return done && match ? (this.failAfter?.(match[1] ?? "", match[2] ?? "") ?? done) : done;
  }

  private carryOut(seen: Seen): Answer | null {
    const [path = ""] = seen.path.split("?");
    const match = /^\/api\/([a-zA-Z]+)\/(put|get|add|delete|query|patch)$/.exec(path);
    const body = seen.body !== null && isRecord(seen.body) ? seen.body : null;

    if (seen.method !== "POST" || !match || body === null) return null;

    const [, name = "", action = ""] = match;
    const failed = this.fail?.(name, action);

    if (failed) return failed;

    const rows = this.table(name);
    const docs = (Array.isArray(body.docs) ? body.docs : []).filter(isRecord);
    const ids = (Array.isArray(body.ids) ? body.ids : []).filter((id): id is string => typeof id === "string");

    if (action === "put") {
      for (const doc of docs) this.put(name, doc);

      return { body: {} };
    }

    if (action === "add") {
      if (docs.some((doc) => rows.has(String(doc.id)))) return { body: { error: "id already exists" }, status: 409 };

      for (const doc of docs) this.put(name, doc);

      return { body: {} };
    }

    if (action === "delete") {
      for (const id of ids) rows.delete(id);

      return { body: {} };
    }

    if (action === "get") return { body: ids.map((id): JsonValue => structuredClone(rows.get(id) ?? null)) };

    if (action === "patch") return this.patch(name, body);

    const wanted = body.value;
    const field = typeof body.field === "string" ? body.field : "";

    return { body: [...rows.values()].filter((row) => (body.op === "in" && Array.isArray(wanted) ? wanted.includes(row[field] ?? null) : row[field] === wanted)) };
  }

  private patch(name: string, body: JsonObject): Answer {
    if (this.old) return { body: { error: "unknown action: patch" }, status: 404 };

    const ops = (Array.isArray(body.patches) ? body.patches : []).filter(isRecord);
    const rows = this.table(name);

    for (const op of ops) {
      const refused = refusedField(name, op);

      if (refused) return { body: { error: `${refused} cannot be patched` }, status: 400 };
    }

    this.beforePatch?.(name, ops);

    const next = new Map<string, JsonObject>();
    const patched: number[] = [];

    for (const [index, op] of ops.entries()) {
      const row = next.get(String(op.id)) ?? structuredClone(rows.get(String(op.id)));

      if (!row) {
        patched.push(0);
        continue;
      }

      for (const [field, value] of Object.entries(isRecord(op.expect) ? op.expect : {})) {
        if (stable(row[field] ?? null) !== stable(value)) return { body: { current: { [field]: row[field] ?? null }, error: "expected value differs", index }, status: 409 };
      }

      Object.assign(row, isRecord(op.set) ? op.set : {});

      for (const field of Array.isArray(op.unset) ? op.unset : []) delete row[String(field)];

      for (const [field, list] of Object.entries(isRecord(op.append) ? op.append : {})) {
        const have = Array.isArray(row[field]) ? row[field].map(String) : [];

        row[field] = [...have, ...(Array.isArray(list) ? list.map(String).filter((id) => !have.includes(id)) : [])];
      }

      for (const [field, list] of Object.entries(isRecord(op.remove) ? op.remove : {})) {
        // like the real store: remove on a field that is absent or null leaves it as it is
        if (Array.isArray(row[field])) row[field] = row[field].map(String).filter((id) => !(Array.isArray(list) ? list.map(String) : []).includes(id));
      }

      next.set(String(op.id), row);
      patched.push(1);
    }

    for (const [id, row] of next) rows.set(id, row);

    return { body: { docs: [], patched } };
  }
}

/** The fields the real store refuses in a patch: `id`, and what only a whole-row put may change (workspaceId and cwd of a chat, convId of a message). */
function refusedField(table: string, op: JsonObject): string | null {
  const named = [...Object.keys(isRecord(op.set) ? op.set : {}), ...(Array.isArray(op.unset) ? op.unset.map(String) : [])];
  const locked = table === "conversations" ? ["id", "workspaceId", "cwd"] : table === "messages" ? ["id", "convId"] : ["id"];

  return named.find((field) => locked.includes(field)) ?? null;
}

/** JSON with sorted keys: two values are equal when this is. */
export function stable(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;

  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key] ?? null)}`).join(",")}}`;

  return JSON.stringify(value);
}
