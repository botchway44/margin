// The slash commands of the chat screen. A command is ONE word (`/help`); a line with more words, or a path like `/etc/hosts`, is a message to the model.
// Every command only reads or changes the screen and the chat name; none reaches the model, `/model` only SHOWS the running model, and nothing here starts a
// tool, a network call or a file write (`/copy` is done by the controller, with the last answer's cleaned text).
import { showCommand, type ChatInfo } from "../chat-commands.js";

export type SlashResult =
  | { kind: "send" }
  | { kind: "notice"; text: string }
  | { kind: "quit" }
  | { kind: "new" }
  | { kind: "clear" }
  | { kind: "copy" };

export const HELP_TEXT = [
  "/help this list   /new a new chat   /folder the working folder   /model the running model (read only)",
  "/clear clear the screen   /copy copy the last answer   /status   /chat   /quit stop",
  "keys: Ctrl-C stops the running turn (twice quits)   Ctrl-L redraws   up arrow recalls a line   y a n answer a shell question once it is fully shown",
].join("\n");

export function runSlash(text: string, info: ChatInfo, modelName: string | null): SlashResult {
  switch (text) {
    case "/quit":
    case "/exit":
      return { kind: "quit" };
    case "/new":
      return { kind: "new" };
    case "/clear":
      return { kind: "clear" };
    case "/copy":
      return { kind: "copy" };
    case "/help":
      return { kind: "notice", text: HELP_TEXT };
    case "/model":
      return { kind: "notice", text: `model: ${modelName === null ? "" : `${modelName} · `}${info.model}` };
    case "/folder":
      return { kind: "notice", text: `folder: ${info.folder} · tools: ${info.tools} · approvals: ${info.approval}` };
    default: {
      const shown = showCommand(text, info);

      return shown === null ? { kind: "send" } : { kind: "notice", text: shown.trimEnd() };
    }
  }
}
