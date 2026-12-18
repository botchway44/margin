// What a run reads besides its arguments: the settings the request is built under, and the date `get_datetime` answers with.
import { readFileSync } from "node:fs";
import { UsageError } from "./args.js";
import { isRecord, parseJson, tryParseJson, type JsonObject } from "./json.js";
import type { SettingIgnoredEvent } from "./events.js";
import type { StoreClient } from "./store-client.js";

/**
 * The settings of the app's settings registry that reach a request or a chat's name, at their default (ui/apps/chat/src/lib/constants/settings.constants.ts:
 * `backend_sampling` is false, the title is the first non-empty line). A saved setting wins over these.
 */
export const DEFAULT_SETTINGS: JsonObject = { backend_sampling: false, titleGenerationUseFirstLine: true };

/** The saved settings of the store (`Margin.config`, the key the app's settings page writes), over the defaults, over by a `--settings` file. */
export async function loadSettings(store: StoreClient, file: string | undefined): Promise<JsonObject> {
  const saved = (await store.prefs())["Margin.config"];
  const parsed = saved ? tryParseJson(saved) : null;
  const fromFile = file ? parseJson(readFileSync(file, "utf8")) : {};

  if (file && !isRecord(fromFile)) throw new UsageError(`--settings ${file} must hold a JSON object`);

  return { ...DEFAULT_SETTINGS, ...(parsed !== null && isRecord(parsed) ? parsed : {}), ...(isRecord(fromFile) ? fromFile : {}) };
}

/**
 * `--date`: a day or a moment. Reads ISO text (2026-12-17, 2026-12-17T14:30) and the LongMemEval spelling ("2023/05/30 (Tue) 23:40"): the weekday in
 * brackets is dropped and slashes become dashes. Local time, as the app's clock is.
 */
export function parseDate(text: string): Date {
  const cleaned = text.replace(/\s*\([A-Za-z]{3,9}\)\s*/g, " ").trim().replace(/^(\d{4})\/(\d\d)\/(\d\d)/, "$1-$2-$3").replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d)/, "$1T$2");
  const date = /^\d{4}-\d\d-\d\d$/.test(cleaned) ? new Date(`${cleaned}T00:00`) : new Date(cleaned);

  if (Number.isNaN(date.getTime())) throw new UsageError(`--date "${text}" is not a date (try 2026-12-17 or 2026-12-17T14:30)`);

  return date;
}

/** The clock `get_datetime` reads: `--date` when given, the real time otherwise. */
export function clockFor(date: string | undefined): () => Date {
  if (date === undefined) return () => new Date();

  const fixed = parseDate(date);

  return () => fixed;
}


/**
 * The window of the model, in tokens: `--window`, else what the model server says (`GET /props`, default_generation_settings.n_ctx: the app reads the
 * same, stores/llama-server contextSize). Null when neither says.
 */
export async function readWindow(flag: number | undefined, modelUrl: string, fetchImpl: typeof fetch = fetch): Promise<{ tokens: number; source: "flag" | "props" } | null> {
  if (flag !== undefined) return { source: "flag", tokens: flag };

  try {
    const response = await fetchImpl(`${modelUrl.replace(/\/+$/, "")}/props`, { signal: AbortSignal.timeout(5000) });
    const body = response.ok ? tryParseJson(await response.text()) : null;
    const settings = body !== null && isRecord(body) ? body.default_generation_settings : undefined;
    const tokens = isRecord(settings) ? settings.n_ctx : undefined;

    return typeof tokens === "number" && tokens > 0 ? { source: "props", tokens } : null;
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "TypeError")) return null;

    throw error;
  }
}

/** The saved settings the app honours that margin-cli does not (yet): one event each. */
export function ignoredSettings(settings: JsonObject): SettingIgnoredEvent[] {
  return settings.compactionUseSummaryModel === false
    ? [{ event: "setting_ignored", setting: "compactionUseSummaryModel", value: false, why: "the summary is always written through the store's /api/summarize; the chat model is not asked to write it" }]
    : [];
}
