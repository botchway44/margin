// What `chat` passes to every `ask` turn: shared by the plain loop and the interactive screen.
import type { Flags } from "./args.js";

export const MODEL_DEFAULT = "http://127.0.0.1:8123";

/** flags `chat` passes to every turn unchanged */
const PASS_STRING = ["folder", "tools", "window", "settings", "threshold", "max-turns", "model-name", "effort", "workspace"] as const;

/** The turn limit `chat` gives each turn unless `--max-turns` says otherwise: the app's own default (30), so a person is asked to steer sooner. `ask` keeps its own default (cli.ts DEFAULT_MAX_TURNS, 200): it is not passed through this file. */
export const CHAT_DEFAULT_MAX_TURNS = 30;

/** The `ask` arguments every turn starts with (the turn adds `--conv` and `--question`). */
export function askBase(flags: Flags, storeUrl: string, model: string, approval: string): string[] {
  const base: string[] = ["--store", storeUrl, "--model", model];

  for (const name of PASS_STRING) {
    const value = flags.string(name) ?? (flags.number(name) === undefined ? undefined : String(flags.number(name)));

    if (value !== undefined) base.push(`--${name}`, value);
  }

  if (!base.includes("--max-turns")) base.push("--max-turns", String(CHAT_DEFAULT_MAX_TURNS));
  if (flags.boolean("no-cwd")) base.push("--no-cwd");
  if (flags.boolean("no-search-chats")) base.push("--no-search-chats");
  if (flags.string("tools")?.includes("shell")) base.push("--shell-approval", approval);

  return base;
}
