// The boundary between what the store says and what the picker draws. Every string that came from the store (chat names, workspace names, message text, tool
// names, error words) is made safe here, in ONE place, and reaches the views only as one of these nominal types: the private field makes the type nominal, so
// an object literal does not fit and no view can be handed raw store text.
import { cleanText } from "../tui/clean-text.js";

/** cleaned, and every run of whitespace (newlines, tabs) made one space: what a table cell or a one-line preview shows */
export function flatText(raw: string): string {
  return cleanText(raw).replace(/\s+/g, " ").trim();
}

export interface RawRow {
  id: string;
  name: string;
  workspace: string;
  lastModified: number;
  pinned: boolean;
  priv: boolean;
}

/** One chat of the list. `wireId` is the id exactly as the store knows it: it is used to ask for the chat and never drawn. */
export class CleanRow {
  readonly #cleaned = true;
  readonly id: string;
  readonly name: string;
  readonly workspace: string;
  readonly lastModified: number;
  readonly pinned: boolean;
  readonly priv: boolean;

  private constructor(private readonly raw: RawRow) {
    this.id = flatText(raw.id);
    this.name = flatText(raw.name);
    this.workspace = flatText(raw.workspace);
    this.lastModified = Number.isFinite(raw.lastModified) ? raw.lastModified : 0;
    this.pinned = raw.pinned;
    this.priv = raw.priv;
  }

  static of(raw: RawRow): CleanRow {
    return new CleanRow(raw);
  }

  /** the store's own id of the chat, for the request path only */
  wireId(): string {
    return this.raw.id;
  }

  isCleaned(): boolean {
    return this.#cleaned;
  }
}

export type LineRole = "you" | "assistant" | "tool";

/** One line of a chat's transcript: `text` keeps the message's own line breaks, `flat` is one line. */
export class CleanLine {
  readonly #cleaned = true;
  readonly text: string;
  readonly flat: string;

  private constructor(
    readonly role: LineRole,
    raw: string,
  ) {
    this.text = cleanText(raw);
    this.flat = flatText(raw);
  }

  static of(role: LineRole, raw: string): CleanLine {
    return new CleanLine(role, raw);
  }

  isCleaned(): boolean {
    return this.#cleaned;
  }
}

/** A page of a chat's current branch, oldest first, and the cursor for the stretch above it. */
export interface CleanPage {
  lines: CleanLine[];
  nextCursor: string | null;
}

export interface RowPage {
  rows: CleanRow[];
  nextCursor: string | null;
}
