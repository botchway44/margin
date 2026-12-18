// The app's recorded requests (desktop/test/golden/requests/*.json, B1's goldens), what margin-cli's request is compared with, and the ONE place that says
// how the two may differ. Nothing is loosened: the comparison is the app's own (the normaliser and the first-difference report are its modules, loaded
// from desktop/test/helpers) and byte for byte on what is left after the transformations below.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord, parseJson, type JsonObject, type JsonValue } from "../../src/json.js";
import { findRepoRoot } from "../../src/stack.js";

// The app's own helper modules are plain ES modules (no types): they are read as they are, and what the parity test uses of them is given its types here.
import * as normaliseModule from "../../../../../desktop/test/helpers/request-normalise.mjs";
import * as kitModule from "../../../../../desktop/test/helpers/request-golden-kit.mjs";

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

export function normaliser(places: Places): RequestNormaliser {
  return normaliseModule.normaliser(places);
}

export function leftovers(json: string): string[] {
  return normaliseModule.leftovers(json);
}

export function firstDifference(a: JsonValue, b: JsonValue): string | null {
  return kitModule.firstDifference(a, b);
}

export const topics: string[] = kitModule.topics;

export function longText(topic: string): string {
  return kitModule.longText(topic);
}

const repo = findRepoRoot();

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
export const V1_TOOLS = ["file_glob_search", "grep_search", "read_file", "get_datetime", "notebook_index", "notebook_read", "notebook_resume", "notebook_search", "output_read", "search_chats"];

function toolName(tool: JsonValue): string {
  return isRecord(tool) && isRecord(tool.function) && typeof tool.function.name === "string" ? tool.function.name : "";
}

/**
 * T1, the tool subset: margin-cli offers 10 of the app's 52 tools by default (v1; the owner's list), 12 with `--tools files-write`. The expected list is the app's own
 * list cut down to those names, same order, same definitions. The app's NEW chat also leaves out search_chats: the app disables search_chats by default
 * (migration.service.ts "search-chats-default-disabled-v1" puts its key in the tool defaults and in every chat), and a chat made from the page copies those
 * defaults (conversations createConversation: getToolPolicySnapshot), while a chat that is only written into the store (a seeded chat, one margin-cli
 * makes) has no policy and keeps the tool. margin-cli's v1 offers it (the owner's list) and `--no-search-chats` turns it off; the definition the
 * tool-round golden holds is put in the new-chat expectation (`searchChats`).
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

    if (again <= 0) return m;

    // what is cut must be what it is said to be: a whole earlier copy of the notes, with no pins block in it (the pins are in the copy that stays)
    const head = m.content.slice(0, again);

    if (head.includes("Pins for this chat") || !head.endsWith("\n\n") || !m.content.slice(again).includes("Pins for this chat")) throw new Error("withoutDuplicatedNotes: the first copy is not the notes without the pins block");

    return { ...m, content: m.content.slice(again) };
  });
}

export function expectedBody(body: JsonObject, tools: JsonValue[], options: { duplicatedNotes?: boolean }): JsonObject {
  const once = options.duplicatedNotes ? withoutDuplicatedNotes(Array.isArray(body.messages) ? body.messages : []) : Array.isArray(body.messages) ? body.messages : [];
  const messages = withoutJobsPart(once);

  return { ...body, messages, tools };
}

export function expectedSummary(summary: JsonObject): JsonObject {
  return { ...summary, messages: withoutJobsPart(Array.isArray(summary.messages) ? summary.messages : []) };
}
