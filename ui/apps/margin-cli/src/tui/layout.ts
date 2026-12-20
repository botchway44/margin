// Small pure helpers of the chat screen: what the status line says at a given width, and the words of a tool card.
import { LIVE_ALL_BANNER } from "../live-shell-rules.js";
import type { Facts, ToolCard } from "./state.js";

/** below this many columns the optional fields (folder, tools, durations) are dropped */
export const NARROW = 60;

/** 4200 -> "4.2K", 128000 -> "128K", 900 -> "900" */
export function tokenCount(n: number): string {
  if (n < 1000) return String(n);

  const k = n / 1000;

  return `${k >= 100 ? Math.round(k) : Math.round(k * 10) / 10}K`;
}

export function seconds(ms: number): string {
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

export interface StatusInput {
  /** the name from --model-name, or null (the url is then shown: the events and /props carry no name the CLI reads) */
  modelName: string | null;
  modelUrl: string;
  folder: string;
  tools: string;
  facts: Facts;
  /** a live chat whose commands are all approved: said in the status line always */
  liveAll?: boolean;
}

/**
 * The fields of the status line, in order. Only what exists is shown: the context window comes from the run's own start event (the flag or the server's
 * /props), the used tokens from the last answer, and nothing about speed (the events carry no decode rate).
 */
export function statusFields(input: StatusInput, columns: number): string[] {
  const { facts } = input;
  const fields = [input.modelName ?? input.modelUrl, ...(input.liveAll ? [LIVE_ALL_BANNER] : [])];

  if (facts.lastStepTokens !== null || facts.windowTokens !== null) {
    const used = facts.lastStepTokens === null ? "?" : tokenCount(facts.lastStepTokens);

    fields.push(facts.windowTokens === null ? `ctx ${used}` : `ctx ${used} / ${tokenCount(facts.windowTokens)}`);
  }

  if (columns >= NARROW) {
    if (facts.lastTurnMs !== null) fields.push(`last turn ${seconds(facts.lastTurnMs)}`);

    fields.push(input.folder, `tools: ${input.tools}`);
  }

  return fields;
}

export const ICON: Record<ToolCard["status"], string> = { failed: "✗", ok: "✓", refused: "⊘", running: "◦" };

/** the left part of a tool card: icon, name (a shell command is `$`), and the argument */
export function cardLabel(card: ToolCard): string {
  return `${ICON[card.status]} ${card.shell ? "$" : card.name} ${card.detail}`.trimEnd();
}

/** the right part: how long it took (or took so far), and nothing at all on a narrow terminal */
export function cardDuration(card: ToolCard, now: number, columns: number): string {
  if (columns < NARROW) return "";

  return seconds(card.durationMs ?? Math.max(0, now - card.startedAt));
}
