// Auto-compaction, the app's own steps (stores/chat/index.svelte.ts: shouldAutoCompact, estimateBranchTokens, compactConversation, summarizeIntoNode),
// built from the core's functions. The decision is pure (testable with hand-worked numbers); the work goes through the store's endpoints.
import {
  appendNotes,
  canAppendNotes,
  canCompactMessages,
  COMPACTION,
  compactionCut,
  estimateMessageTokens,
  fitForSummary,
  MessageRole,
  MessageType,
  preserveWithinBudget,
  sliceAtLastCompaction,
  tokenScale,
  type CoreMessage,
} from "@margin/agent-core";
import type { ChatWriter } from "./chat-writer.js";
import { toApiMessages } from "./convert.js";
import type { CompactionEvent, EventSink } from "./events.js";
import { parseJson } from "./json.js";
import type { ChatContext, RequestBuilder } from "./request-builder.js";
import type { HeldPins } from "./pins.js";
import type { EpisodeMessage, StoreClient } from "./store-client.js";

export interface CompactionSettings {
  /** the model's window in tokens (`--window`) */
  window: number;
  /** the share of the window at which a chat compacts (`--threshold`, the app's default 0.7) */
  threshold: number;
  /** steps kept as written, at most (the app's default 5) */
  preserveSteps: number;
  /** token cap on those steps (the app's default 3000) */
  preserveTokens: number;
  prompt: string;
}

export function defaultCompaction(window: number, threshold: number = COMPACTION.AUTO_THRESHOLD): CompactionSettings {
  return { preserveSteps: COMPACTION.DEFAULT_PRESERVED_STEPS, preserveTokens: COMPACTION.DEFAULT_PRESERVED_TOKENS, prompt: COMPACTION.DEFAULT_PROMPT, threshold, window };
}

/** The steps a compaction keeps as written (compactionPreserve). */
export function preserveFor(view: CoreMessage[], settings: CompactionSettings): number {
  return preserveWithinBudget(view, settings.preserveSteps, settings.preserveTokens);
}

/** Rough size of the next request: the branch since the last compaction, the notes in every request, and text about to be sent (estimateBranchTokens). */
export function estimateBranchTokens(branch: CoreMessage[], notesChars: number, extraChars: number): number {
  const view = sliceAtLastCompaction(branch);

  return view.reduce((sum, m) => sum + estimateMessageTokens(m), 0) + Math.ceil(((notesChars + extraChars) / COMPACTION.CHARS_PER_TOKEN) * tokenScale());
}

export interface CompactionVerdict {
  fire: boolean;
  estimatedTokens: number;
  /** window * threshold: the estimate has to be above it */
  limitTokens: number;
  /** false: there is nothing before the kept steps to summarize */
  compactable: boolean;
}

export function shouldCompact(branch: CoreMessage[], notesChars: number, extraChars: number, settings: CompactionSettings): CompactionVerdict {
  const limitTokens = settings.window * settings.threshold;
  const compactable = canCompactMessages(branch, preserveFor(sliceAtLastCompaction(branch), settings));
  const estimatedTokens = estimateBranchTokens(branch, notesChars, extraChars);

  return { compactable, estimatedTokens, fire: compactable && estimatedTokens > limitTokens, limitTokens };
}

/** The notes of the last compaction in the branch, as written, or null (earlierNotes). */
function earlierNotes(branch: CoreMessage[]): string | null {
  for (let i = branch.length - 1; i >= 0; i--) {
    const m = branch[i];

    if (m && m.type === MessageType.COMPACTION && m.content.trim()) return m.content;
  }

  return null;
}

function episodesBefore(branch: CoreMessage[]): number {
  return branch.filter((m) => m.type === MessageType.COMPACTION && m.content.trim()).length;
}

export interface CompactionDeps {
  store: StoreClient;
  writer: ChatWriter;
  builder: RequestBuilder;
  /** the chat context at the moment of the compaction (its held pins block is the one the summary request carries) */
  context: ChatContext;
  held: HeldPins;
  settings: CompactionSettings;
  chatName: string;
  sink: EventSink;
  signal?: AbortSignal;
}

/** Summarizes everything before the kept steps into a compaction node at the end of the branch. Returns the branch after it, or the same branch when nothing could be cut. */
export async function compactBranch(deps: CompactionDeps, branch: CoreMessage[]): Promise<CoreMessage[]> {
  const { store, writer, builder, context, settings } = deps;
  const source = sliceAtLastCompaction(branch);
  const preserve = preserveFor(source, settings);
  const cut = compactionCut(source, preserve);
  const last = branch[branch.length - 1];

  if (cut === null || !last) return branch;

  const notesChars = context.notes.text.length + context.notes.folderText.length;
  const tokensBefore = estimateBranchTokens(branch, notesChars, 0);
  const earlier = earlierNotes(branch);
  const append = canAppendNotes(earlier);
  const toSummarize = append ? source.slice(0, cut).filter((m) => m.type !== MessageType.COMPACTION) : source.slice(0, cut);

  // the request the chat sends, cut before the kept steps: the app's own request messages, shrunk to what the summary writer can take
  const request = toApiMessages(builder.normalize({ ...context, branch: toSummarize }));
  const writerLimit = await store.summaryInputLimit();
  const summaryLimit = Math.min(Math.floor(settings.window * 0.75), writerLimit);
  const messages = Number.isFinite(summaryLimit) ? fitForSummary(request, summaryLimit) : request;
  const result = await store.summarize(parseJsonArray(messages), settings.prompt, deps.signal);
  const node = await writer.append({
    content: append && earlier ? appendNotes(earlier, result.summary) : result.summary,
    kept: preserve,
    role: MessageRole.USER,
    // the node sits just after the last message, so a chat's dates stay the dates of its messages
    timestamp: last.timestamp + 1,
    type: MessageType.COMPACTION,
  });
  const episode = episodesBefore(branch) + 1;
  const saved = await store.saveEpisode(writer.convId, deps.chatName, episode, toSummarize.filter(isEpisodeMessage).map(toEpisode), result.summary);

  if (saved.ledger || saved.manifest) await writer.update(node.id, { ...(saved.ledger ? { ledger: saved.ledger } : {}), ...(saved.manifest ? { manifest: saved.manifest } : {}) });

  // the pins block is built again from the store, the compaction folds the pin notes into it (rebuildHeldPins)
  await deps.held.rebuild(writer.convId);

  const after = await writer.branch();
  const event: CompactionEvent = {
    episode,
    event: "compaction",
    kind: "auto",
    summaryChars: result.summary.length,
    threshold: settings.threshold,
    tokensAfter: estimateBranchTokens(after, notesChars, 0),
    tokensBefore,
    window: settings.window,
  };

  deps.sink.emit(event);

  return after;
}

function parseJsonArray(messages: object[]) {
  const value = parseJson(JSON.stringify(messages));

  return Array.isArray(value) ? value : [];
}

function isEpisodeMessage(m: CoreMessage): boolean {
  return m.type !== MessageType.COMPACTION && m.type !== MessageType.ROOT && m.role !== MessageRole.SYSTEM;
}

function toEpisode(m: CoreMessage): EpisodeMessage {
  return {
    content: m.content,
    id: m.id,
    role: m.role,
    timestamp: m.timestamp,
    ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}),
    ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
  };
}
