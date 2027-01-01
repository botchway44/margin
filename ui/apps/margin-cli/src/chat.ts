// `margin-cli chat`: an interactive chat in the terminal. It is `ask` in a loop: one stack, one chat (the same --conv), one turn per line.
import type { CliDeps } from "./cli.js";
import { EXIT } from "./cli.js";
import type { Flags } from "./args.js";
import { showCommand } from "./chat-commands.js";
import { LineReader } from "./line-reader.js";
import type { LineReader as ReaderCore } from "./approval-input.js";
import { parseEventLine, plainLine, stoppedNotice } from "./event-view.js";
import { MODEL_DEFAULT, askBase } from "./chat-base.js";
import { wantsTui } from "./tui-gate.js";
import { plainHistory, type HistoryLine } from "./chat-history.js";
import { ERASE_STATUS, StatusLine, drawStatus, redrawStatus } from "./chat-status.js";

export interface ChatDeps {
  deps: CliDeps;
  flags: Flags;
  /** the store's url (the stack was started by the caller) */
  storeUrl: string;
  /** runs one `ask` command line and returns its exit code; its JSON lines go to `out` */
  runTurn(argv: string[], out: (text: string) => void, lineReader: LineReader, err: (text: string) => void): Promise<number>;
  /** the interactive screen's turn: the same command line, answers read from `reader` (single keys), and a signal that stops this turn */
  runTurnWith?(argv: string[], out: (text: string) => void, reader: ReaderCore, err: (text: string) => void, signal: AbortSignal): Promise<number>;
  write(text: string): void;
  /** the chat is in the owner's live store: the status line says when the model is awaited (the app may be using it) */
  live?: boolean;
  /** true on a dumb terminal (TERM=dumb): the status line never draws or erases, so no escape codes are written */
  plain?: boolean;
  /** the last messages of a chat that is continued (`margin chats`, Enter), already cleaned: shown once before the first prompt */
  history?: HistoryLine[];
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

/** The exit word and turn count of a `run_end` line, or ["", 0] for any other line. */
function parsedExit(line: string): [string, number] {
  const view = parseEventLine(line);

  return view?.kind === "run_end" ? [view.exit, view.turns] : ["", 0];
}

/** One JSON event line as a short human line, or null when it is not worth showing (the facts come from `parseEventLine`, shared with the interactive screen). */
export function renderEvent(line: string): string | null {
  const view = parseEventLine(line);

  return view === null ? null : plainLine(view);
}

export async function runChat(chat: ChatDeps): Promise<number> {
  const { deps, flags } = chat;
  const model = flags.string("model") ?? MODEL_DEFAULT;
  let conv = flags.string("conv") ?? `chat-${Date.now().toString(36)}`;
  let convCount = 0;
  const approval = flags.string("shell-approval") ?? "ask";

  if (deps.stdinIsTTY !== true || deps.stdoutIsTTY !== true || deps.stdin === undefined) {
    chat.write(`${deps.program ?? "margin-cli"} chat needs a terminal (stdin and stdout); use \`ask\` in scripts\n`);

    return EXIT.usage;
  }

  if (deps.stdout !== undefined && wantsTui({ env: deps.env ?? {}, flags, stdinIsTTY: true, stdoutIsTTY: true })) {
    // loaded only here: `ask` and the plain loop never import ink or react
    const { runTuiChat } = await import("./tui/run.js");

    return runTuiChat(chat);
  }

  const base = askBase(flags, chat.storeUrl, model, approval);

  chat.write(`${deps.program ?? "margin-cli"} chat · model ${model}${model.includes(":8123") ? " (the shared live model: a turn holds its slot)" : ""} · chat ${conv}\ntype your message; /quit to stop, /help for commands\n${plainHistory(chat.history ?? [])}`);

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
    let stoppedShown = false;
    // the live status line: one terminal line, erased before any normal line and when the turn ends
    const status = new StatusLine(chat.now ?? Date.now, chat.live === true);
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
        if (stoppedNotice(...parsedExit(eventLine)) !== null) stoppedShown = true;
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

    if (code !== EXIT.ok && code !== EXIT.compactionFailed && !stoppedShown) chat.write(`  (turn ended with exit ${code})\n`);
    if (deps.signal?.aborted === true) break;
  }

  reader.close();
  chat.write(`\nbye (${turnCount} turn${turnCount === 1 ? "" : "s"})\n`);

  return EXIT.ok;
}
