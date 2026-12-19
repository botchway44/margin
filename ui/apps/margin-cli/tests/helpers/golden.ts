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
export const V1_TOOLS = ["file_glob_search", "grep_search", "read_file", "compact_context", "get_datetime", "notebook_index", "notebook_read", "notebook_resume", "notebook_search", "output_read", "search_chats"];

/** T1 with the shell: the same cut, plus write_file, edit_file and exec_shell_command (`{ write: true, shell: true }`), in the app's order (the shell is among the server tools, by name). */
export const SHELL_TOOLS = [...V1_TOOLS, "write_file", "edit_file", "exec_shell_command"];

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

/** T1 for `{ write: true, shell: true }`: the app's list cut to SHELL_TOOLS. */
export function shellTools(app: JsonValue[]): JsonValue[] {
  return app.filter((t) => SHELL_TOOLS.includes(toolName(t)));
}

const JOBS_PART = "\n\nConnectors a scheduled job may use";

/**
 * T2, the connector notes: the app's system message holds a part naming the connectors a scheduled job may use (`jobConnectors`), built from the app's connector
 * and scheduling tools; margin-cli has no connectors, so that part is not there. The part runs from its heading to the next blank line (or the end): what
 * follows it (the person's own system message, in one unit scenario) stays.
 */
export function withoutJobsPart(messages: JsonValue[]): JsonValue[] {
  return messages.map((m, i) => {
    if (i !== 0 || !isRecord(m) || m.role !== "system" || typeof m.content !== "string") return m;

    const at = m.content.indexOf(JOBS_PART);

    if (at < 0) return m;

    const end = m.content.indexOf("\n\n", at + 2 + JOBS_PART.length - 2);

    return { ...m, content: end < 0 ? m.content.slice(0, at) : m.content.slice(0, at) + m.content.slice(end) };
  });
}

export function expectedBody(body: JsonObject, tools: JsonValue[]): JsonObject {
  const messages = withoutJobsPart(Array.isArray(body.messages) ? body.messages : []);

  return { ...body, messages, tools };
}

export function expectedSummary(summary: JsonObject): JsonObject {
  return { ...summary, messages: withoutJobsPart(Array.isArray(summary.messages) ? summary.messages : []) };
}
