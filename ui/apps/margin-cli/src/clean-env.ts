// margin-cli's OWN process environment. A command in the headless fence can read the environment of any other process of the same user (`sysctl
// KERN_PROCARGS2`, what `ps eww` shows) and no sandbox rule closes it, and the kernel keeps the environment a process was started with: deleting names from
// `process.env` later changes nothing. So when this process will start a store (`stack`) or runs commands in one (`ask --tools shell`), it replaces itself
// (`process.execve`, same pid) with a copy that was started with an allowlisted environment, and refuses to go on when it cannot.
import { STACK_ENV_ALLOWLIST } from "./stack.js";

/** Set on the restarted process: it says "I was started clean". A second restart would be a loop, so a marked process that still holds other names refuses instead. */
const MARKER = "MARGIN_CLI_CLEAN_ENV";

/** What `chat` itself reads and a command can learn nothing secret from: where the live store is (address, data folder) and the terminal's own switches. */
const CHAT_ENV = ["MARGIN_STORE_URL", "MARGIN_DATA_DIR", "TERM", "NO_COLOR", "COLORTERM"];

/** What margin-cli itself reads or passes on: the store's names, its own HOME and the uv cache folder (stack.ts). Nothing else crosses. */
export const CLI_ENV_ALLOWLIST: readonly string[] = [...STACK_ENV_ALLOWLIST, "HOME", "UV_CACHE_DIR", "__CF_USER_TEXT_ENCODING", MARKER, ...CHAT_ENV];

/** True for the command lines whose process a command in the fence could be next to: every `stack`, and an `ask` or a `chat` that offers the shell (`--tools` holding `shell`). */
export function needsCleanEnv(args: readonly string[]): boolean {
  const [command = ""] = args;

  if (command === "stack") return true;

  if (command !== "ask" && command !== "chat") return false;

  for (let i = 1; i < args.length; i++) {
    const token = args[i] ?? "";
    const value = token === "--tools" ? args[i + 1] : token.startsWith("--tools=") ? token.slice("--tools=".length) : undefined;

    if (value !== undefined && value.split(",").some((group) => group.trim() === "shell")) return true;
  }

  return false;
}

/** The names in `env` that are not on the allowlist (values never looked at, never printed). */
export function strayNames(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).filter((name) => !CLI_ENV_ALLOWLIST.includes(name));
}

export function cleanedEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};

  for (const name of CLI_ENV_ALLOWLIST) {
    const value = env[name];

    if (value !== undefined) clean[name] = value;
  }

  clean[MARKER] = "1";

  return clean;
}

export interface CleanEnvProcess {
  env: NodeJS.ProcessEnv;
  execPath: string;
  execArgv: string[];
  argv: string[];
  execve?: (file: string, args?: readonly string[], env?: NodeJS.ProcessEnv) => never;
}

/**
 * Called first thing by the bin. Returns null when nothing is to be done (the command line is not one that needs it, or the environment is already clean) and
 * a refusal sentence (exit 2) when it needs a clean environment and this Node cannot replace itself. Otherwise it does not return: the process is replaced.
 */
export function ensureCleanEnv(proc: CleanEnvProcess, args: readonly string[]): string | null {
  if (!needsCleanEnv(args)) return null;

  const stray = strayNames(proc.env);

  if (stray.length === 0) return null;

  // already restarted once and the system added names of its own: never a second restart (a loop), and never a go-on with a dirty environment
  if (proc.env[MARKER] === "1") return `this process was restarted with a clean environment and still holds names outside the allowlist (${stray.join(", ")}): start margin-cli with \`env -i PATH="$PATH" HOME="$HOME" margin-cli ...\``;

  if (typeof proc.execve !== "function") return "margin-cli runs the shell (and starts stores) only from a clean environment, and this Node has no process.execve to restart itself with one: start margin-cli with `env -i PATH=\"$PATH\" HOME=\"$HOME\" margin-cli ...`";

  return proc.execve(proc.execPath, [proc.execPath, ...proc.execArgv, ...proc.argv.slice(1)], cleanedEnv(proc.env));
}
