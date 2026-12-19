// `margin-cli chat`: an interactive chat in the terminal. It is `ask` in a loop: one stack, one chat (the same --conv), one turn per line.
import type { CliDeps } from "./cli.js";
import { EXIT } from "./cli.js";
import type { Flags } from "./args.js";
import { showCommand } from "./chat-commands.js";
import { LineReader } from "./line-reader.js";
import { ERASE_STATUS, StatusLine, drawStatus, redrawStatus } from "./chat-status.js";

const MODEL_DEFAULT = "http://127.0.0.1:8123";

/** flags `chat` passes to every turn unchanged */
const PASS_STRING = ["folder", "tools", "window", "settings", "threshold", "max-turns", "model-name", "effort"] as const;

export interface ChatDeps {
  deps: CliDeps;
  flags: Flags;
  /** the store's url (the stack was started by the caller) */
  storeUrl: string;
  /** runs one `ask` command line and returns its exit code; its JSON lines go to `out` */
  runTurn(argv: string[], out: (text: string) => void, lineReader: LineReader, err: (text: string) => void): Promise<number>;
  write(text: string): void;
  /** true on a dumb terminal (TERM=dumb): the status line never draws or erases, so no escape codes are written */
  plain?: boolean;
  /** the clock of the status line (tests give a fake one) */
  now?: () => number;
  /** calls `fn` every `ms` until the returned function is called (default: setInterval) */
  every?: (fn: () => void, ms: number) => () => void;
}

const STATUS_MS = 1000;
const realEvery = (fn: () => void, ms: number): (() => void) => {
  const timer = setInterval(fn, ms);

  return () => clearInterval(timer);
};

/** One JSON event line as a short human line, or null when it is not worth showing. */
export function renderEvent(line: string): string | null {
  let event: Record<string, unknown>;

  try {
    event = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return line.trim() === "" ? null : line;
  }

  const kind = event.event;

  if (kind === "answer") return `\n${String(event.text ?? "").trim()}\n`;

  if (kind === "tool_call") {
    const name = String(event.name ?? "tool");
    let args: Record<string, unknown> = {};

    try {
      args = JSON.parse(String(event.arguments ?? "{}")) as Record<string, unknown>;
    } catch {
      args = {};
    }

    const detail = name === "exec_shell_command" ? String(args.command ?? "") : String(args.path ?? args.query ?? args.pattern ?? "");

    return `  · ${name === "exec_shell_command" ? "$" : name} ${detail.replace(/\s+/g, " ").slice(0, 160)}`;
  }

  if (kind === "shell") return event.refusal ? `    refused: ${String(event.refusal)}` : `    exit ${String(event.exitCode)}`;
  if (kind === "run_start") return Array.isArray(event.warnings) && event.warnings.length > 0 ? `  ! ${(event.warnings as string[]).join("\n  ! ")}` : null;
  if (kind === "error") return `  error: ${String(event.message ?? JSON.stringify(event))}`;

  return null;
}

export async function runChat(chat: ChatDeps): Promise<number> {
  const { deps, flags } = chat;
  const model = flags.string("model") ?? MODEL_DEFAULT;
  let conv = flags.string("conv") ?? `chat-${Date.now().toString(36)}`;
  let convCount = 0;
  const approval = flags.string("shell-approval") ?? "ask";

  if (deps.stdinIsTTY !== true || deps.stdoutIsTTY !== true || deps.stdin === undefined) {
    chat.write("margin-cli chat needs a terminal (stdin and stdout); use `ask` in scripts\n");

    return EXIT.usage;
  }

  const base: string[] = ["--store", chat.storeUrl, "--model", model];

  for (const name of PASS_STRING) {
    const value = flags.string(name) ?? (flags.number(name) === undefined ? undefined : String(flags.number(name)));

    if (value !== undefined) base.push(`--${name}`, value);
  }

  if (flags.boolean("no-cwd")) base.push("--no-cwd");
  if (flags.boolean("no-search-chats")) base.push("--no-search-chats");
  if (flags.string("tools")?.includes("shell")) base.push("--shell-approval", approval);

  chat.write(`margin-cli chat · model ${model}${model.includes(":8123") ? " (the shared live model: a turn holds its slot)" : ""} · chat ${conv}\ntype your message; /quit to stop, /help for commands\n`);

  // ONE reader owns the terminal: the you> prompt and every approval prompt read through it
  const reader = new LineReader(deps.stdin, chat.write);
  let turnCount = 0;

  for (;;) {
    const line = await reader.readLine("\nyou> ", deps.signal);

    if (line === null) break;

    const text = line.trim();

    if (text === "") continue;
    if (text === "/quit" || text === "/exit") break;

    const folderText = flags.string("folder") ?? (flags.boolean("no-cwd") ? "(none: the chat's own folder)" : "(the folder margin-cli was started in)");
    const reply = showCommand(text, { approval, conv, folder: folderText, model, tools: flags.string("tools") ?? "v1", turns: turnCount });

    if (reply !== null) {
      chat.write(reply);
      continue;
    }

    if (text === "/new") {
      convCount += 1;
      conv = `${flags.string("conv") ?? "chat"}-${convCount + 1}-${Date.now().toString(36)}`;
      chat.write(`new chat ${conv}\n`);
      continue;
    }

    if (text === "/folder") {
      chat.write(`folder: ${folderText} · tools: ${flags.string("tools") ?? "v1"} · approvals: ${approval}\n`);
      continue;
    }

    let pending = "";
    // the live status line: one terminal line, erased before any normal line and when the turn ends
    const status = new StatusLine(chat.now ?? Date.now);
    // the status sits on its own line and the cursor on the line below it; once the person has typed a whole line ahead the cursor is further down, so the status is left alone (no redraw, no erase)
    let drawn = false;
    let frozen = false;
    const plain = chat.plain === true;
    const erase = (): void => {
      if (reader.buffered() > 0) frozen = true;
      if (drawn && !frozen && !plain) chat.write(ERASE_STATUS);
      drawn = false;
    };
    const draw = (): void => {
      if (plain) return;
      if (reader.buffered() > 0) frozen = true;
      if (frozen) return;

      const text = status.render();

      if (text === null) return erase();
      chat.write(drawn ? redrawStatus(text) : drawStatus(text));
      drawn = true;
    };
    const emit = (chunk: string): void => {
      pending += chunk;

      let at = pending.indexOf("\n");

      while (at >= 0) {
        const eventLine = pending.slice(0, at);
        const shown = renderEvent(eventLine);

        status.onEvent(eventLine);
        if (status.hidden || shown !== null) erase();
        if (shown !== null) chat.write(`${shown}\n`);
        pending = pending.slice(at + 1);
        at = pending.indexOf("\n");
      }
    };

    const say = (text: string): void => {
      erase();
      deps.err(text);
    };

    turnCount += 1;
    status.reset();
    draw();

    const stopTicking = (chat.every ?? realEvery)(draw, STATUS_MS);
    let code: number;

    try {
      code = await chat.runTurn(["ask", ...base, "--conv", conv, "--question", text], emit, reader, say);
    } finally {
      stopTicking();
      erase();
    }

    chat.write(`${status.summary()}\n`);

    if (code !== EXIT.ok && code !== EXIT.compactionFailed) chat.write(`  (turn ended with exit ${code})\n`);
    if (deps.signal?.aborted === true) break;
  }

  reader.close();
  chat.write(`\nbye (${turnCount} turn${turnCount === 1 ? "" : "s"})\n`);

  return EXIT.ok;
}
