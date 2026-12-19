// `margin-cli chat`: an interactive chat in the terminal. It is `ask` in a loop: one stack, one chat (the same --conv), one turn per line.
import { createInterface } from "node:readline";
import type { CliDeps } from "./cli.js";
import { EXIT } from "./cli.js";
import type { Flags } from "./args.js";

const MODEL_DEFAULT = "http://127.0.0.1:8123";

/** flags `chat` passes to every turn unchanged */
const PASS_STRING = ["folder", "tools", "window", "settings", "threshold", "max-turns", "model-name"] as const;

export interface ChatDeps {
  deps: CliDeps;
  flags: Flags;
  /** the store's url (the stack was started by the caller) */
  storeUrl: string;
  /** runs one `ask` command line and returns its exit code; its JSON lines go to `out` */
  runTurn(argv: string[], out: (text: string) => void): Promise<number>;
  write(text: string): void;
}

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
  const conv = flags.string("conv") ?? `chat-${Date.now().toString(36)}`;
  const approval = flags.string("shell-approval") ?? "auto";

  if (deps.stdinIsTTY !== true || deps.stdoutIsTTY !== true || deps.stdin === undefined) {
    chat.write("margin-cli chat needs a terminal (stdin and stdout); use `ask` in scripts\n");

    return EXIT.usage;
  }

  if (approval === "ask") {
    chat.write("chat: --shell-approval ask is not available yet (it needs the shared line reader); use auto (default, fenced) or all\n");

    return EXIT.usage;
  }

  const base: string[] = ["--store", chat.storeUrl, "--model", model, "--conv", conv];

  for (const name of PASS_STRING) {
    const value = flags.string(name) ?? (flags.number(name) === undefined ? undefined : String(flags.number(name)));

    if (value !== undefined) base.push(`--${name}`, value);
  }

  if (flags.boolean("no-cwd")) base.push("--no-cwd");
  if (flags.boolean("no-search-chats")) base.push("--no-search-chats");
  if (flags.string("tools")?.includes("shell")) base.push("--shell-approval", approval);

  chat.write(`margin-cli chat · model ${model}${model.includes(":8123") ? " (the shared live model: a turn holds its slot)" : ""} · chat ${conv}\ntype your message; /quit to stop, /help for commands\n`);

  const rl = createInterface({ input: deps.stdin, output: undefined, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  let turnCount = 0;

  for (;;) {
    chat.write("\nyou> ");

    const next = await lines.next();

    if (next.done === true) break;

    const text = String(next.value).trim();

    if (text === "") continue;
    if (text === "/quit" || text === "/exit") break;

    if (text === "/help") {
      chat.write("/quit stop · /folder show the working folder · /help this list\nany other line is sent to the model; the chat keeps its history\n");
      continue;
    }

    if (text === "/folder") {
      chat.write(`folder: ${flags.string("folder") ?? (flags.boolean("no-cwd") ? "(none: the chat's own folder)" : "(the folder margin-cli was started in)")} · tools: ${flags.string("tools") ?? "v1"} · approvals: ${approval}\n`);
      continue;
    }

    let pending = "";
    const emit = (chunk: string): void => {
      pending += chunk;

      let at = pending.indexOf("\n");

      while (at >= 0) {
        const shown = renderEvent(pending.slice(0, at));

        if (shown !== null) chat.write(`${shown}\n`);
        pending = pending.slice(at + 1);
        at = pending.indexOf("\n");
      }
    };

    turnCount += 1;

    const code = await chat.runTurn(["ask", ...base, "--question", text], emit);

    if (code !== EXIT.ok && code !== EXIT.compactionFailed) chat.write(`  (turn ended with exit ${code})\n`);
    if (deps.signal?.aborted === true) break;
  }

  rl.close();
  chat.write(`\nbye (${turnCount} turn${turnCount === 1 ? "" : "s"})\n`);

  return EXIT.ok;
}
