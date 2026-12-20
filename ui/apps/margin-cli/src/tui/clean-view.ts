// The boundary between what the events say and what the screen draws: every string of a view item goes through `cleanText`, and a shell command through
// `escapeText` first (newlines shown as `\n`, other control characters as `\xNN`). The reducer (`state.ts`) accepts only a CleanView, so no component can be
// handed raw event text.
import { escapeText } from "../approval.js";
import type { EventView } from "../event-view.js";
import { cleanText } from "./clean-text.js";

/** A view item whose strings were all cleaned. Only `cleanView` makes one (the private field makes the type nominal: an object literal does not fit). */
export class CleanView {
  readonly #cleaned = true;

  private constructor(readonly view: EventView) {}

  static of(view: EventView): CleanView {
    return new CleanView(cleanedCopy(view));
  }

  isCleaned(): boolean {
    return this.#cleaned;
  }
}

/** a command, in full, as one inert string: control characters written out as `\n` and `\xNN`, then cleaned again */
export function safeCommand(command: string): string {
  return cleanText(escapeText(command));
}

function cleanedCopy(view: EventView): EventView {
  switch (view.kind) {
    case "text":
      return { kind: "text", text: cleanText(view.text) };
    case "answer":
      return { ...view, text: cleanText(view.text) };
    case "tool_call":
      return { ...view, detail: view.shell ? safeCommand(view.detail) : cleanText(view.detail).replace(/\s+/g, " ").trim(), id: cleanText(view.id), name: cleanText(view.name) };
    case "tool_result":
      return { ...view, id: cleanText(view.id), name: cleanText(view.name) };
    case "shell":
      return { ...view, exitCode: cleanText(view.exitCode), id: cleanText(view.id), refusal: view.refusal === null ? null : cleanText(view.refusal) };
    case "run_start":
      return { ...view, modelUrl: view.modelUrl === null ? null : cleanText(view.modelUrl), warnings: view.warnings.map(cleanText) };
    case "error":
      return { kind: "error", message: cleanText(view.message) };
    case "approval_request":
      return { ...view, command: safeCommand(view.command), flagged: view.flagged === null ? null : cleanText(view.flagged), folder: cleanText(escapeText(view.folder)) };
    case "approval_answer":
      return { ...view, by: cleanText(view.by), decision: cleanText(view.decision) };
  }
}

export const cleanView = (view: EventView): CleanView => CleanView.of(view);
