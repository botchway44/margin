// Makes the lines a continued chat shows: the last HISTORY_MAX messages of the chat, oldest first, every string cleaned (the ONE function that makes untrusted text
// safe for a terminal). The caller hands over text that already passed the reader; it is cleaned again here, whatever it is.
import { HISTORY_MAX, type HistoryLine } from "../chat-history.js";
import { cleanText } from "../tui/clean-text.js";

/** the last `HISTORY_MAX` lines, oldest first, each cleaned; a line that is empty once cleaned is dropped */
export function toHistory(lines: readonly HistoryLine[]): HistoryLine[] {
  return lines
    .map((line): HistoryLine => ({ role: line.role, text: cleanText(line.text) }))
    .filter((line) => line.text.trim() !== "")
    .slice(-HISTORY_MAX);
}
