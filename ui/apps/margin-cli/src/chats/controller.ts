// The brain of the picker, with no Ink in it (tests drive it with fake timers and a fake or real reader). It owns the list, the cursor, the filter, the preview and
// the transcript, and asks the store only through a `PickerReader` (which only reads). Rules: the next page is asked for when the cursor is within PAGE_AHEAD rows
// of the end, a typed filter is sent 200 ms after the last key and an answer to an older query is dropped, a preview is asked for 150 ms after the cursor stops,
// cached by chat and last-modified time, and a request made stale by a newer selection is aborted.
import type { ChatsReader } from "./reader.js";
import { ChatsError, chatIdRefusal } from "./reader.js";
import type { CleanLine, CleanRow } from "./clean.js";

export type PickerReader = Pick<ChatsReader, "page" | "messages">;

export const PAGE_AHEAD = 20;
export const FILTER_MS = 200;
export const PREVIEW_MS = 150;
export const PREVIEW_LINES = 8;
export const TRANSCRIPT_PAGE = 50;
const CACHE_SIZE = 40;
/** after a failed next page, how long before moving the cursor asks again */
export const MORE_BACKOFF_MS = 5000;

export type ListState = "loading" | "ready" | "empty" | "nomatch" | "error";
export type PreviewState = { kind: "none" } | { kind: "loading" } | { kind: "ready"; lines: CleanLine[] } | { kind: "failed"; message: string };

export interface TranscriptState {
  row: CleanRow;
  /** oldest first */
  lines: CleanLine[];
  /** the cursor for the stretch above `lines`, or null when this is the start of the chat */
  nextCursor: string | null;
  loading: boolean;
  error: string | null;
}

export interface PickerState {
  list: ListState;
  error: string | null;
  /** the words of a failed next page (the list keeps what it has); null when the last one worked */
  moreError: string | null;
  rows: CleanRow[];
  cursor: number;
  filter: string;
  filtering: boolean;
  hasMore: boolean;
  previewOn: boolean;
  preview: PreviewState;
  transcript: TranscriptState | null;
  help: boolean;
  /** Enter on a chat: its id, handed back to the command layer, which continues the chat (the picker quits at once) */
  chosen: string | null;
  /** why Enter did not open the chat under the cursor (an id the reader will not put in a request); cleared by the next key that moves */
  refused: string | null;
  quit: boolean;
}

export interface PickerOptions {
  /** the store's address, for words on screen */
  url: string;
  previewOn?: boolean;
}

/** (generic only so a caught value of any type is accepted and narrowed here) */
function wordsOf<T>(error: T): string {
  return error instanceof ChatsError ? error.message : "the picker could not read the store";
}

function isAbort<T>(error: T): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export class PickerController {
  private state: PickerState;
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private activeQuery = "";
  private listAbort: AbortController | null = null;
  private previewAbort: AbortController | null = null;
  private transcriptAbort: AbortController | null = null;
  private filterTimer: NodeJS.Timeout | null = null;
  private previewTimer: NodeJS.Timeout | null = null;
  private loadingMore = false;
  private moreBlockedUntil = 0;
  private nextCursor: string | null = null;
  private readonly cache = new Map<string, CleanLine[]>();

  constructor(
    private readonly reader: PickerReader,
    readonly options: PickerOptions,
  ) {
    this.state = { cursor: 0, error: null, moreError: null, filter: "", filtering: false, hasMore: false, chosen: null, help: false, list: "loading", preview: { kind: "none" }, previewOn: options.previewOn ?? true, quit: false, refused: null, rows: [], transcript: null };
  }

  getState = (): PickerState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => void this.listeners.delete(listener);
  };

  private set(patch: Partial<PickerState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  start(): void {
    void this.loadFirst("");
  }

  // ---- the list

  private async loadFirst(query: string): Promise<void> {
    const gen = ++this.generation;

    this.listAbort?.abort();
    this.activeQuery = query;
    this.loadingMore = false;

    const abort = new AbortController();

    this.listAbort = abort;
    this.moreBlockedUntil = 0;
    this.set({ error: null, list: "loading", moreError: null });

    try {
      const page = await this.reader.page({ query: query === "" ? undefined : query, signal: abort.signal });

      if (gen !== this.generation) return;

      this.set({ cursor: 0, hasMore: page.nextCursor !== null, list: page.rows.length > 0 ? "ready" : query === "" ? "empty" : "nomatch", rows: page.rows });
      this.nextCursor = page.nextCursor;
      this.after();
    } catch (error) {
      if (gen !== this.generation || isAbort(error)) return;

      this.set({ error: wordsOf(error), list: "error", rows: [] });
    }
  }

  private async loadMore(): Promise<void> {
    if (this.loadingMore || this.nextCursor === null || Date.now() < this.moreBlockedUntil) return;

    const gen = this.generation;
    const abort = new AbortController();

    this.loadingMore = true;
    this.listAbort = abort;

    try {
      const page = await this.reader.page({ cursor: this.nextCursor, query: this.activeQuery === "" ? undefined : this.activeQuery, signal: abort.signal });

      if (gen !== this.generation) return;

      this.nextCursor = page.nextCursor;
      this.loadingMore = false;
      this.set({ hasMore: page.nextCursor !== null, moreError: null, rows: [...this.state.rows, ...page.rows] });
      this.after();
    } catch (error) {
      if (gen !== this.generation || isAbort(error)) return;

      this.loadingMore = false;
      this.moreBlockedUntil = Date.now() + MORE_BACKOFF_MS;
      this.set({ moreError: wordsOf(error) });
    }
  }

  /** after the cursor or the list changed: the next page when near the end, and the preview of the row under the cursor */
  private after(): void {
    if (this.state.hasMore && this.state.rows.length - 1 - this.state.cursor <= PAGE_AHEAD) void this.loadMore();

    this.schedulePreview();
  }

  move(delta: number): void {
    const last = this.state.rows.length - 1;

    if (last < 0) return;

    const cursor = Math.min(last, Math.max(0, this.state.cursor + delta));

    if (cursor === this.state.cursor) return;

    this.set({ cursor, refused: null });
    this.after();
  }

  top(): void {
    this.move(-this.state.cursor);
  }

  bottom(): void {
    this.move(this.state.rows.length);
  }

  selected(): CleanRow | null {
    return this.state.rows[this.state.cursor] ?? null;
  }

  // ---- the filter

  beginFilter(): void {
    this.set({ filtering: true });
  }

  setFilter(text: string): void {
    this.set({ filter: text });

    if (this.filterTimer !== null) clearTimeout(this.filterTimer);

    this.filterTimer = setTimeout(() => {
      this.filterTimer = null;
      void this.loadFirst(this.state.filter);
    }, FILTER_MS);
  }

  /** Enter: leave the typing, keep the filter, and send it now if it is still waiting */
  endFilter(): void {
    this.set({ filtering: false });

    if (this.filterTimer !== null) {
      clearTimeout(this.filterTimer);
      this.filterTimer = null;
      void this.loadFirst(this.state.filter);
    }
  }

  /** Esc: the filter is gone and the whole list is back */
  clearFilter(): void {
    if (this.filterTimer !== null) clearTimeout(this.filterTimer);

    this.filterTimer = null;

    const changed = this.activeQuery !== "";

    this.set({ filter: "", filtering: false });

    if (changed) void this.loadFirst("");
  }

  // ---- the preview

  togglePreview(): void {
    const on = !this.state.previewOn;

    this.set({ preview: { kind: "none" }, previewOn: on });
    this.cancelPreview();

    if (on) this.schedulePreview();
  }

  private cancelPreview(): void {
    if (this.previewTimer !== null) clearTimeout(this.previewTimer);

    this.previewTimer = null;
    this.previewAbort?.abort();
    this.previewAbort = null;
  }

  private schedulePreview(): void {
    this.cancelPreview();

    const row = this.selected();

    if (!this.state.previewOn || this.state.transcript !== null || row === null) return;

    const cached = this.cache.get(cacheKey(row));

    if (cached !== undefined) {
      this.set({ preview: { kind: "ready", lines: cached } });

      return;
    }

    this.set({ preview: { kind: "loading" } });
    this.previewTimer = setTimeout(() => void this.loadPreview(row), PREVIEW_MS);
  }

  private async loadPreview(row: CleanRow): Promise<void> {
    const abort = new AbortController();

    this.previewTimer = null;
    this.previewAbort = abort;

    try {
      const page = await this.reader.messages(row, { limit: PREVIEW_LINES, signal: abort.signal });

      if (abort.signal.aborted) return;

      this.cache.set(cacheKey(row), page.lines);

      if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value ?? "");

      if (this.selected() === row) this.set({ preview: { kind: "ready", lines: page.lines } });
    } catch (error) {
      if (abort.signal.aborted || isAbort(error)) return;

      this.set({ preview: { kind: "failed", message: wordsOf(error) } });
    }
  }

  // ---- continuing a chat

  /** Enter: the chat under the cursor is the one to continue. Nothing happens with no list yet (loading, empty, an error); an id the reader refuses is told, not opened. */
  choose(): void {
    const row = this.selected();

    if (row === null || this.state.list === "loading") return;

    const id = row.wireId();

    if (chatIdRefusal(id) !== null) return this.set({ refused: "this chat has an id that cannot be opened from here" });

    // the picker is done: the command layer continues the chat (this file never asks for a token or a write)
    this.quit();
    this.set({ chosen: id });
  }

  // ---- the transcript

  openTranscript(): void {
    const row = this.selected();

    if (row === null) return;

    this.cancelPreview();
    this.transcriptAbort?.abort();
    this.set({ transcript: { error: null, lines: [], loading: true, nextCursor: null, row } });
    void this.fetchTranscript(row, null);
  }

  loadOlder(): void {
    const open = this.state.transcript;

    if (open === null || open.loading || open.nextCursor === null) return;

    this.set({ transcript: { ...open, loading: true } });
    void this.fetchTranscript(open.row, open.nextCursor);
  }

  private async fetchTranscript(row: CleanRow, cursor: string | null): Promise<void> {
    const abort = new AbortController();

    this.transcriptAbort = abort;

    try {
      const page = await this.reader.messages(row, { cursor, limit: TRANSCRIPT_PAGE, signal: abort.signal });
      const open = this.state.transcript;

      if (abort.signal.aborted || open === null || open.row !== row) return;

      this.set({ transcript: { ...open, error: null, lines: [...page.lines, ...open.lines], loading: false, nextCursor: page.nextCursor } });
    } catch (error) {
      const open = this.state.transcript;

      if (abort.signal.aborted || isAbort(error) || open === null) return;

      this.set({ transcript: { ...open, error: wordsOf(error), loading: false } });
    }
  }

  closeTranscript(): void {
    this.transcriptAbort?.abort();
    this.set({ transcript: null });
    this.schedulePreview();
  }

  toggleHelp(): void {
    this.set({ help: !this.state.help });
  }

  quit(): void {
    for (const timer of [this.filterTimer, this.previewTimer]) if (timer !== null) clearTimeout(timer);

    this.filterTimer = null;
    this.previewTimer = null;
    this.generation++;
    this.listAbort?.abort();
    this.previewAbort?.abort();
    this.transcriptAbort?.abort();
    this.set({ quit: true });
  }
}

function cacheKey(row: CleanRow): string {
  return `${row.wireId()}|${row.lastModified}`;
}
