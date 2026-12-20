// What the picker's panes say, as rows of text with a tone: the preview of a chat, the transcript, the help. Pure (no Ink): every row is already cut or padded to its
// width, so what is counted is what is drawn. Everything here is made of clean types (clean.ts) and fixed words.
import stringWidth from "string-width";
import { wrapText } from "../tui/paging.js";
import type { CleanLine, CleanRow, LineRole } from "./clean.js";
import { fit } from "./columns.js";
import type { PreviewState } from "./controller.js";
import { PREVIEW_LINES } from "./controller.js";

export type Tone = "head" | "dim" | "bold" | "sel" | "err" | "plain" | "you" | "tool";
export interface Row {
  text: string;
  tone: Tone;
}

const GUTTER: Record<LineRole, string> = { assistant: "ai   ", tool: "tool ", you: "you  " };
const GUTTER_WIDTH = 5;
const TONE: Record<LineRole, Tone> = { assistant: "plain", tool: "tool", you: "you" };

export const blank = (width: number): Row => ({ text: " ".repeat(Math.max(0, width)), tone: "plain" });

/** the preview of the selected chat in exactly `height` rows of `width` columns: its name, one line about what is shown, then the newest messages, one line each */
export function previewRows(row: CleanRow | null, preview: PreviewState, width: number, height: number): Row[] {
  const out: Row[] = [];

  if (row === null || height <= 0) return Array.from({ length: Math.max(0, height) }, () => blank(width));

  out.push({ text: fit(`${row.name === "" ? "(no name)" : row.name}${row.priv ? " [priv]" : ""}`, width), tone: "bold" });

  if (preview.kind === "ready") {
    out.push({ text: fit(preview.lines.length === 0 ? "no messages" : `latest ${PREVIEW_LINES} of the current branch`, width), tone: "dim" });

    for (const line of preview.lines.slice(-(height - 2))) out.push({ text: fit(`${GUTTER[line.role]}${line.flat}`, width), tone: TONE[line.role] });
  } else if (preview.kind === "failed") out.push({ text: fit(preview.message, width), tone: "err" });
  else out.push({ text: fit(preview.kind === "loading" ? "loading…" : "", width), tone: "dim" });

  while (out.length < height) out.push(blank(width));

  return out.slice(0, height);
}

/** The whole transcript as rows, oldest first: the role in a gutter, the text wrapped, a blank row between messages. */
export function transcriptRows(lines: CleanLine[], width: number): Row[] {
  const body = Math.max(2, width - GUTTER_WIDTH);
  const rows: Row[] = [];

  lines.forEach((line, i) => {
    if (i > 0) rows.push(blank(width));

    let first = true;

    for (const paragraph of line.text.split("\n")) {
      for (const part of wrapText(paragraph, body)) {
        rows.push({ text: fit(`${first ? GUTTER[line.role] : " ".repeat(GUTTER_WIDTH)}${part}`, width), tone: TONE[line.role] });
        first = false;
      }
    }
  });

  return rows;
}

const HELP: readonly (readonly [string, string])[] = [
  ["↑ ↓  j k", "move"],
  ["PgUp PgDn", "move a page"],
  ["g  G", "first and last chat"],
  ["/", "filter by name or words (Enter keeps it, Esc clears it)"],
  ["Enter", "continue this chat here, in the terminal"],
  ["o", "read the chat (read-only)"],
  ["p", "show or hide the preview"],
  ["h  ?", "this help"],
  ["q  Esc", "quit (Esc clears a filter first)"],
  ["Ctrl-C", "quit"],
];

export function helpRows(width: number): Row[] {
  return [{ text: fit("margin chats: help", width), tone: "bold" }, blank(width), ...HELP.map(([key, what]): Row => ({ text: fit(`${key.padEnd(11)}${what}`, width), tone: "plain" })), blank(width), { text: fit("any key closes this", width), tone: "dim" }];
}

/** a row's text is exactly its width (the tests rely on it) */
export const widthOf = (row: Row): number => stringWidth(row.text);
