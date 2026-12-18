import { createHash } from "node:crypto";
import type { JsonValue } from "./json.js";

/**
 * JSON with the keys of every object sorted and no spaces, so the same request body always gives the same text. A field set to undefined is
 * left out, as JSON.stringify leaves it out of the request that is sent.
 */
export function stableStringify(value: JsonValue | undefined): string {
  if (value === undefined) return "null";

  if (value === null || typeof value !== "object") return JSON.stringify(value);

  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;

  const entries = Object.entries(value)
    .filter((entry): entry is [string, JsonValue] => entry[1] !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);

  return `{${entries.join(",")}}`;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
