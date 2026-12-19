// The small slash commands of `margin-cli chat` that only SHOW something. They never reach the model and never change a setting.

export interface ChatInfo {
  /** the chat id the next turn uses */
  conv: string;
  /** text for the working folder, as `/folder` shows it */
  folder: string;
  model: string;
  approval: string;
  tools: string;
  turns: number;
}

/** every command, for `/help`: the three that change the session (/new, /quit, /exit) are handled in chat.ts */
export const HELP =
  "/new start a new chat (same store) · /status model, chat, folder, tools, approvals, turns · /model the model url · /chat the chat id · /folder the working folder\n" +
  "/clear clear the screen · /help this list · /quit stop\nany other line is sent to the model; the chat keeps its history\n";

const CLEAR = "\x1b[2J\x1b[H";
/** a command is ONE word: a line with a path (`/etc/hosts`) or more words (`/tmp is full`) is a message to the model, never a command */
const ONE_WORD = /^\/[a-z][a-z-]*$/;

/**
 * The text to print for a show-only command, or null when the line is not one of them (it is a message, or a command chat.ts handles).
 * An unknown single word gets a short answer instead of being sent to the model as if it were a message.
 */
export function showCommand(text: string, info: ChatInfo): string | null {
  switch (text) {
    case "/help":
      return HELP;
    case "/status":
      return `model ${info.model} · chat ${info.conv} · folder ${info.folder} · tools ${info.tools} · approvals ${info.approval} · ${info.turns} turn${info.turns === 1 ? "" : "s"}\n`;
    case "/model":
      return `model: ${info.model}\n`;
    case "/chat":
      return `chat: ${info.conv}\n`;
    case "/clear":
      return CLEAR;
    case "/new":
    case "/quit":
    case "/exit":
    case "/folder":
      return null;
    default:
      return ONE_WORD.test(text) ? `unknown command ${text}: /help lists them (add a word after it to send it to the model as a message)\n` : null;
  }
}
