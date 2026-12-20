// The table of the picker, as pure functions: how wide each column is for a terminal width, and one row or the header as a line of EXACTLY that width.
// Widths are measured per grapheme with `string-width` (the function Ink measures with), so a CJK or emoji name is cut and padded by what it draws, never split.
import stringWidth from "string-width";
import { NARROW } from "../tui/layout.js";
import type { CleanRow } from "./clean.js";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** the cursor mark and its gap */
const MARKER = 2;
const WORKSPACE = 20;
const USED = 10;
const MARKS = 8;
/** below this many columns the last-used column goes too */
const VERY_NARROW = 40;
const MIN_NAME = 16;

export interface ColumnPlan {
  /** 0 means the column is not drawn */
  name: number;
  workspace: number;
  used: number;
  marks: number;
  /** the width of every line */
  total: number;
}

export function planColumns(columns: number): ColumnPlan {
  const workspace = columns >= NARROW ? WORKSPACE : 0;
  const used = columns >= VERY_NARROW ? USED : 0;
  const gaps = 1 + (workspace > 0 ? 1 : 0) + (used > 0 ? 1 : 0);
  const name = Math.max(MIN_NAME, columns - MARKER - workspace - used - MARKS - gaps);

  return { marks: MARKS, name, total: Math.max(columns, MARKER + name + workspace + used + MARKS + gaps), used, workspace };
}

/** `text` as exactly `width` columns: padded, or cut at a grapheme boundary with an ellipsis (a wide grapheme that does not fit is left out, the gap padded) */
export function fit(text: string, width: number): string {
  if (width <= 0) return "";

  const flat = text.replace(/[\r\n\t]/g, " ");

  if (stringWidth(flat) <= width) return flat + " ".repeat(width - stringWidth(flat));

  let out = "";
  let used = 0;

  for (const { segment } of segmenter.segment(flat)) {
    const size = stringWidth(segment);

    if (used + size > width - 1) break;

    out += segment;
    used += size;
  }

  return `${out}…${" ".repeat(width - 1 - used)}`;
}

/** "now", "3 m", "2 h", "5 d", a date (UTC) past 30 days, "" for a chat with no time */
export function relativeTime(ms: number, now: number): string {
  if (!(ms > 0)) return "";

  const age = Math.max(0, now - ms);

  if (age < 60_000) return "now";

  if (age < 3_600_000) return `${Math.floor(age / 60_000)} m`;

  if (age < 86_400_000) return `${Math.floor(age / 3_600_000)} h`;

  if (age < 30 * 86_400_000) return `${Math.floor(age / 86_400_000)} d`;

  return new Date(ms).toISOString().slice(0, 10);
}

function join(plan: ColumnPlan, marker: string, name: string, workspace: string, used: string, marks: string): string {
  const cells = [fit(name, plan.name), ...(plan.workspace > 0 ? [fit(workspace, plan.workspace)] : []), ...(plan.used > 0 ? [fit(used, plan.used)] : []), fit(marks, plan.marks)];

  return fit(`${marker}${cells.join(" ")}`, plan.total);
}

export function headerLine(plan: ColumnPlan): string {
  return join(plan, "  ", "name", "project", "last used", "marks");
}

export function marksOf(row: CleanRow): string {
  return [row.pinned ? "pin" : "", row.priv ? "priv" : ""].filter(Boolean).join(" ");
}

export function rowLine(row: CleanRow, plan: ColumnPlan, selected: boolean, now: number): string {
  return join(plan, selected ? "▸ " : "  ", row.name === "" ? "(no name)" : row.name, row.workspace, relativeTime(row.lastModified, now), marksOf(row));
}
