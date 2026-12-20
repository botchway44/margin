// A shell command (and the folder and the flagged note that come with it) that is taller than the terminal cannot be shown in one piece: it is cut into pages,
// and the person has to see every one before a key can approve it (a harmless-looking tail must not hide a harmful head).
// Every row is made here to fit the width, measured with the same function Ink measures with (`string-width`, per grapheme), so the rows counted are the
// rows drawn. Pure: widths in, rows out.
import stringWidth from "string-width";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** `text` cut into lines of at most `width` columns, nothing dropped: the lines joined are the text (an empty text is one empty line) */
export function wrapText(text: string, width: number): string[] {
  // a line break or tab inside metadata would add rows nobody counted
  const flat = text.replace(/[\r\n\t]/g, " ");
  const limit = Math.max(2, width);
  const lines: string[] = [];
  let line = "";
  let used = 0;

  for (const { segment } of segmenter.segment(flat)) {
    const size = stringWidth(segment);

    if (used + size > limit && line !== "") {
      lines.push(line);
      line = "";
      used = 0;
    }

    line += segment;
    used += size;
  }

  lines.push(line);

  return lines;
}

export type RowTone = "command" | "meta" | "flagged";
export interface CardRow {
  text: string;
  tone: RowTone;
}

/**
 * Every row of the card's body: the command (one numbered row per real line, `1 | echo hi`, continuation rows behind a blank number), then the folder, then the
 * flagged note. `commandLines` are the command's real lines, already made visible (`safeCommand`). Each row is at most `width` columns.
 */
export function cardRows(commandLines: string[], folder: string, flagged: string | null, width: number): CardRow[] {
  const gutter = String(commandLines.length).length;
  const text = Math.max(2, width - gutter - 3);
  const rows: CardRow[] = [];

  commandLines.forEach((line, i) => {
    wrapText(line, text).forEach((part, k) => rows.push({ text: `${k === 0 ? String(i + 1).padStart(gutter) : " ".repeat(gutter)} | ${part}`, tone: "command" }));
  });
  for (const part of wrapText(`folder: ${folder}`, width)) rows.push({ text: part, tone: "meta" });

  if (flagged !== null) for (const part of wrapText(`flagged: ${flagged}`, width)) rows.push({ text: part, tone: "flagged" });

  return rows;
}

export interface CardFit {
  /** body rows per page */
  pageRows: number;
  pages: number;
  /** false when even a page of three rows does not fit above the lines kept for the screen */
  fits: boolean;
}

/** The fixed rows of the card: border (2), title, keys line; a page header is one more, only when there is more than one page. */
const CHROME = 4;

/** How the body is cut when `available` rows are free for the whole card (the card's own rows included). */
export function fitCard(bodyRows: number, available: number): CardFit {
  if (bodyRows <= available - CHROME) return { fits: bodyRows >= 1, pageRows: bodyRows, pages: 1 };

  const pageRows = available - CHROME - 1;

  return { fits: pageRows >= 3, pageRows: Math.max(1, pageRows), pages: Math.ceil(bodyRows / Math.max(1, pageRows)) };
}
