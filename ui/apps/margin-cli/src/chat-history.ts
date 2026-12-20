// What a continued chat shows of the chat so far (`margin chats`, Enter): the last messages, so the person sees where they are. The types and the plain loop's
// words live here, with no imports (chat.ts loads this at startup); the lines are made and cleaned in chats/history.ts, and the screen cleans them once more.
/** how many of the latest lines are shown */
export const HISTORY_MAX = 20;

export type HistoryRole = "you" | "assistant" | "tool";

/** one earlier message, already cleaned */
export interface HistoryLine {
  role: HistoryRole;
  text: string;
}

const LABEL: Record<HistoryRole, string> = { assistant: "ai  ", tool: "tool", you: "you " };

/** the plain loop's lines: a heading, then each message behind its role (continuation lines indented), or nothing when there are none */
export function plainHistory(history: readonly HistoryLine[]): string {
  if (history.length === 0) return "";

  const body = history.map((line) => `${LABEL[line.role]} ${line.text.replace(/\n/g, "\n     ")}`);

  return `earlier in this chat (last ${history.length} message${history.length === 1 ? "" : "s"}):\n${body.join("\n")}\n`;
}
