// When `margin-cli chat` draws the interactive screen and when it runs today's plain loop. This file imports nothing heavy: `ink` and `react` are loaded only
// after this says yes (`chat.ts` does a dynamic import), so `ask`, `stack` and every script never pay for them.
import type { Flags } from "./args.js";

export interface TuiGateInput {
  flags: Flags;
  stdinIsTTY: boolean;
  stdoutIsTTY: boolean;
  env: Record<string, string | undefined>;
}

/** The interactive screen needs a terminal on stdin AND stdout; `--plain`, `--json`, `NO_COLOR` and `TERM=dumb` all keep the plain loop. */
export function wantsTui(input: TuiGateInput): boolean {
  if (!input.stdinIsTTY || !input.stdoutIsTTY) return false;
  if (input.flags.boolean("plain") || input.flags.boolean("json")) return false;
  // NO_COLOR is "present and not empty" (no-color.org)
  if ((input.env.NO_COLOR ?? "") !== "") return false;

  const term = input.env.TERM;

  return term !== "dumb";
}
