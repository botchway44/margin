// The app's recorded requests (desktop/test/golden/requests/*.json, B1's goldens), what margin-cli's request is compared with, and the ONE place that says
// how the two may differ. Nothing is loosened: the comparison is the app's own (the normaliser and the first-difference report are its modules, loaded
// from desktop/test/helpers) and byte for byte on what is left after the transformations below.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isRecord, parseJson, type JsonObject, type JsonValue } from "../../src/json.js";
import { findRepoRoot } from "../../src/stack.js";

export interface Places {
  data: string;
  stack: string;
  tmp: string[];
  ui: string;
  store: string;
}

export interface RequestNormaliser {
  value(json: JsonValue): JsonValue;
}

export interface NormaliseModule {
  normaliser(places: Places): RequestNormaliser;
  leftovers(json: string): string[];
}

export interface KitModule {
  firstDifference(a: JsonValue, b: JsonValue): string | null;
  topics: string[];
  longText(topic: string): string;
}

const repo = findRepoRoot();
const helpers = join(repo, "desktop", "test", "helpers");

// the app's own helper modules are plain ES modules with no types: they are loaded through a typed seam
async function load<T>(file: string): Promise<T> {
  const module: T = await import(pathToFileURL(join(helpers, file)).href);

  return module;
}

export const normalise = load<NormaliseModule>("request-normalise.mjs");
export const kit = load<KitModule>("request-golden-kit.mjs");

export interface Golden {
  requests: { headers: JsonObject; body: JsonObject }[];
  summaries: JsonObject[];
}

export function readGolden(name: string): Golden {
  const body = parseJson(readFileSync(join(repo, "desktop", "test", "golden", "requests", `${name}.json`), "utf8"));

  if (!isRecord(body) || !Array.isArray(body.requests) || !Array.isArray(body.summaries)) throw new Error(`golden ${name} is not a golden`);

  return {
    requests: body.requests.filter(isRecord).map((r) => ({ body: isRecord(r.body) ? r.body : {}, headers: isRecord(r.headers) ? r.headers : {} })),
    summaries: body.summaries.filter(isRecord),
  };
}

// ---- the transformations: what the app's request has that margin-cli's cannot have, or the other way round. Each says why.

/** The tools margin-cli offers, in the order the app lists them (its tool list sorts the server's tools first, then the rest by name). Written out, not read from the code under test. */
export const V1_TOOLS = ["file_glob_search", "grep_search", "read_file", "get_datetime", "notebook_index", "notebook_read", "notebook_resume", "notebook_search", "search_chats"];

function toolName(tool: JsonValue): string {
  return isRecord(tool) && isRecord(tool.function) && typeof tool.function.name === "string" ? tool.function.name : "";
}

/**
 * T1, the tool subset: margin-cli offers 9 of the app's 52 tools (v1), by design. The expected list is the app's own list cut down to those names, same
 * order, same definitions. The app's NEW chat also leaves out search_chats (its per-chat tool policy switches it off for a chat made from the page; a
 * chat created through the store keeps it): the definition the tool-round golden holds is put in its place (`searchChats`).
 */
export function v1Tools(app: JsonValue[], searchChats?: JsonValue): JsonValue[] {
  const kept = app.filter((t) => V1_TOOLS.includes(toolName(t)));

  if (!searchChats || kept.some((t) => toolName(t) === "search_chats")) return kept;

  return [...kept, searchChats];
}

const JOBS_PART = "\n\nConnectors a scheduled job may use";

/**
 * T2, the connector notes: the app's system message ends with the line naming the connectors a scheduled job may use (`jobConnectors`), built from the
 * app's connector and scheduling tools. margin-cli has no connectors, so that last part is not there. Cut from its heading to the end.
 */
export function withoutJobsPart(messages: JsonValue[]): JsonValue[] {
  return messages.map((m, i) => {
    if (i !== 0 || !isRecord(m) || m.role !== "system" || typeof m.content !== "string") return m;

    const at = m.content.indexOf(JOBS_PART);

    return at < 0 ? m : { ...m, content: m.content.slice(0, at) };
  });
}

/** T3, the working-directory note: the app, creating a chat, makes its work folder and tells the model with a first user message. margin-cli creates no folder. */
export function withoutWorkDirNote(messages: JsonValue[]): JsonValue[] {
  return messages.filter((m) => !(isRecord(m) && m.role === "user" && typeof m.content === "string" && m.content.startsWith("Set working directory to ")));
}

/**
 * T4, the notes twice (a defect of the APP, found by this test; reported, not copied): when a chat holds pins, the app puts the notes into the system
 * message twice. Its request is built once from the stored messages (the chat's id is known, so the held pins block goes in) and then again from
 * those request messages (no chat id any more, so no pins block): the second text is not the start of the first, and the check that "the notes go in
 * once" (core request/notes.ts withNotes) lets it through. The model gets [notes without pins] + [notes with pins]. margin-cli builds the request once.
 * The expected system message is the app's with its first copy cut off: from the start of the second copy, found by the first paragraph (the principles).
 */
export function withoutDuplicatedNotes(messages: JsonValue[]): JsonValue[] {
  return messages.map((m, i) => {
    if (i !== 0 || !isRecord(m) || m.role !== "system" || typeof m.content !== "string") return m;

    const principles = m.content.slice(0, m.content.indexOf("\n\n"));
    const again = principles ? m.content.indexOf(principles, 1) : -1;

    return again > 0 ? { ...m, content: m.content.slice(again) } : m;
  });
}

export function expectedBody(body: JsonObject, tools: JsonValue[], options: { workDirNote: boolean; duplicatedNotes?: boolean }): JsonObject {
  const once = options.duplicatedNotes ? withoutDuplicatedNotes(Array.isArray(body.messages) ? body.messages : []) : Array.isArray(body.messages) ? body.messages : [];
  const messages = withoutJobsPart(once);

  return { ...body, messages: options.workDirNote ? withoutWorkDirNote(messages) : messages, tools };
}

export function expectedSummary(summary: JsonObject): JsonObject {
  return { ...summary, messages: withoutJobsPart(Array.isArray(summary.messages) ? summary.messages : []) };
}
