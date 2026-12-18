// Plain JSON values and the guards that narrow them. Nothing here casts: a value from the network is checked field by field.

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

/** Parse text that is meant to be JSON. Throws a SyntaxError for anything else. */
export function parseJson(text: string): JsonValue {
  const value: JsonValue = JSON.parse(text);

  return value;
}

/** Parse, or null when the text is not JSON. */
export function tryParseJson(text: string): JsonValue | null {
  try {
    return parseJson(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;

    throw error;
  }
}

export function isRecord(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asString(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function asNumber(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function asArray(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

export function asStrings(value: JsonValue | undefined): string[] {
  return asArray(value).flatMap((item) => (typeof item === "string" ? [item] : []));
}
