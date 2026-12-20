// The input line: text, cursor and the history of earlier lines (up arrow). Pure, so the keys can be tested without a terminal.
import { cleanText } from "./clean-text.js";

export interface LineEdit {
  text: string;
  cursor: number;
  history: string[];
  /** which history line is shown (null: the line being typed) */
  at: number | null;
  /** the line being typed while an older one is shown */
  draft: string;
}

export interface KeyFlags {
  return?: boolean;
  backspace?: boolean;
  delete?: boolean;
  leftArrow?: boolean;
  rightArrow?: boolean;
  upArrow?: boolean;
  downArrow?: boolean;
  home?: boolean;
  end?: boolean;
  ctrl?: boolean;
  meta?: boolean;
  escape?: boolean;
  tab?: boolean;
}

export const emptyEdit = (history: string[] = []): LineEdit => ({ at: null, cursor: 0, draft: "", history, text: "" });

const show = (edit: LineEdit, text: string): LineEdit => ({ ...edit, cursor: text.length, text });

/** typed or pasted text as one clean line */
export function oneLine(text: string): string {
  return cleanText(text).replace(/[\n\t]+/g, " ");
}

/** The edit after one key, and the line to send when Enter was pressed on a non-empty line. */
export function applyKey(edit: LineEdit, input: string, key: KeyFlags): { edit: LineEdit; submit: string | null } {
  if (key.return) {
    const line = edit.text.trim();

    if (line === "") return { edit, submit: null };

    const history = edit.history[edit.history.length - 1] === line ? edit.history : [...edit.history, line];

    return { edit: emptyEdit(history), submit: line };
  }

  if (key.upArrow) {
    if (edit.history.length === 0) return { edit, submit: null };

    const at = edit.at === null ? edit.history.length - 1 : Math.max(0, edit.at - 1);
    const draft = edit.at === null ? edit.text : edit.draft;

    return { edit: { ...show(edit, edit.history[at] ?? ""), at, draft }, submit: null };
  }

  if (key.downArrow) {
    if (edit.at === null) return { edit, submit: null };

    const at = edit.at + 1;

    return { edit: at >= edit.history.length ? { ...show(edit, edit.draft), at: null } : { ...show(edit, edit.history[at] ?? ""), at }, submit: null };
  }

  if (key.leftArrow) return { edit: { ...edit, cursor: Math.max(0, edit.cursor - 1) }, submit: null };
  if (key.rightArrow) return { edit: { ...edit, cursor: Math.min(edit.text.length, edit.cursor + 1) }, submit: null };
  if (key.home || (key.ctrl && input === "a")) return { edit: { ...edit, cursor: 0 }, submit: null };
  if (key.end || (key.ctrl && input === "e")) return { edit: { ...edit, cursor: edit.text.length }, submit: null };
  if (key.ctrl && input === "u") return { edit: { ...edit, cursor: 0, text: edit.text.slice(edit.cursor) }, submit: null };

  if (key.ctrl && input === "w") {
    const head = edit.text.slice(0, edit.cursor).replace(/\s*\S*$/, "");

    return { edit: { ...edit, cursor: head.length, text: head + edit.text.slice(edit.cursor) }, submit: null };
  }

  if (key.backspace || key.delete) {
    if (edit.cursor === 0) return { edit, submit: null };

    return { edit: { ...edit, cursor: edit.cursor - 1, text: edit.text.slice(0, edit.cursor - 1) + edit.text.slice(edit.cursor) }, submit: null };
  }

  if (key.ctrl || key.meta || key.escape || key.tab) return { edit, submit: null };

  const typed = oneLine(input);

  if (typed === "") return { edit, submit: null };

  return { edit: { ...edit, at: null, cursor: edit.cursor + typed.length, text: edit.text.slice(0, edit.cursor) + typed + edit.text.slice(edit.cursor) }, submit: null };
}
