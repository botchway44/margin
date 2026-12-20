// A shell command that is taller than the terminal cannot be shown in one piece: it is cut into pages, and the person has to see every one before a key can
// approve it (a harmless-looking tail must not hide a harmful head). Pure: widths in, lines out.

/** columns a character takes: 2 for the wide East Asian and emoji ranges, 1 otherwise */
function cells(codePoint: number): number {
  const wide =
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd);

  return wide ? 2 : 1;
}

/** The command (already one line of visible characters) cut into lines of at most `width` columns, with nothing dropped: the lines joined are the command. */
export function wrapCommand(command: string, width: number): string[] {
  const limit = Math.max(4, width);
  const lines: string[] = [];
  let line = "";
  let used = 0;

  for (const char of command) {
    const size = cells(char.codePointAt(0) ?? 0);

    if (used + size > limit) {
      lines.push(line);
      line = "";
      used = 0;
    }

    line += char;
    used += size;
  }

  lines.push(line);

  return lines;
}

/** how many pages `lineCount` lines make when a page holds `rows` lines (at least one) */
export function pageCount(lineCount: number, rows: number): number {
  return Math.max(1, Math.ceil(lineCount / Math.max(1, rows)));
}
