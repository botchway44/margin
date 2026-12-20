// The row patch (C-447): what the store's `POST /api/<table>/patch` is asked, and how the same change is made on a store too old to have it.
import { asStrings, type JsonObject, type JsonValue } from "./json.js";

/** One row's change. The store applies set, then unset, then append (an id already in the list is skipped), then remove. `expect` must hold or nothing is written. */
export type PatchOp = {
  id: string;
  set?: JsonObject;
  unset?: string[];
  append?: Record<string, string[]>;
  remove?: Record<string, string[]>;
  expect?: JsonObject;
};

/** Fields the store keeps to its own rules (a whole-row put runs them); a patch never carries these. */
export const LOCKED_FIELDS = ["id", "convId", "workspaceId", "cwd"];

export function expectMet(row: JsonObject, expect: JsonObject | undefined): boolean {
  return Object.entries(expect ?? {}).every(([field, value]) => JSON.stringify(row[field] ?? null) === JSON.stringify(value));
}

/** Changes `row` the way the store would. Used only when the store is too old to do it. */
export function applyPatch(row: JsonObject, op: PatchOp): void {
  Object.assign(row, op.set ?? {});

  for (const field of op.unset ?? []) delete row[field];

  for (const [field, ids] of Object.entries(op.append ?? {})) {
    const have = idsOf(row[field]);

    row[field] = [...have, ...ids.filter((id) => !have.includes(id))];
  }

  for (const [field, ids] of Object.entries(op.remove ?? {})) row[field] = idsOf(row[field]).filter((id) => !ids.includes(id));
}

function idsOf(value: JsonValue | undefined): string[] {
  return asStrings(value);
}
