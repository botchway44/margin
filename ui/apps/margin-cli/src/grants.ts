// The owner's grants for the headless shell (`stack --shell-grant LIST`). They are given when the STORE is started and nowhere else: the store takes them from its
// own command line only, and margin-cli's `ask` has no way to add one. Here: the names are checked (the store is the authority and exits 2 on a name it does
// not know), and the loud lines that say what a grant opens.
import { isAbsolute } from "node:path";
import { UsageError } from "./args.js";

const SIMPLE: readonly string[] = ["network", "home-read", "own-mac", "git", "all"];

/** The comma lists of every `--shell-grant`, one grant each, each checked: a name spelled exactly, or `path:DIR` / `path-write:DIR` with an absolute folder. */
export function parseGrants(values: readonly string[]): string[] {
  const grants = values.flatMap((value) => value.split(",").map((g) => g.trim()));

  for (const grant of grants) {
    const path = grant.startsWith("path-write:") ? grant.slice("path-write:".length) : grant.startsWith("path:") ? grant.slice("path:".length) : null;

    if (path !== null ? !isAbsolute(path) : !SIMPLE.includes(grant)) throw new UsageError(`--shell-grant "${grant}" is not a grant: network, home-read, own-mac, git, all, path:DIR or path-write:DIR (an absolute folder)`);
  }

  return [...new Set(grants)];
}

/**
 * The loud lines for what the store reports it was started with: home-read and all open the owner's secrets to a command, and with a network a command could send
 * them out; own-mac opens local sockets, app launch and Apple Events. Printed on stderr and kept in `run_start.warnings`.
 */
export function grantWarnings(grants: readonly string[]): string[] {
  const has = (name: string): boolean => grants.includes(name);
  const lines: string[] = [];

  if (has("all")) lines.push("shell access: ALL (owner granted at launch): treat this as NO FENCE. Commands can start code outside the fence (open apps, Apple Events) and, with writes anywhere the account may write, plant shell startup files or LaunchAgents that run later, outside it. Only the live Margin data and ports, macOS protections and sudo stay refused");

  if (has("home-read") || has("all")) lines.push("shell access: home-read (owner granted at launch): ~/.ssh, ~/.aws and ~/.config become readable, and a model with network access could send them out");

  if (has("git")) lines.push("shell access: git (model-made .git config/hooks can run code when you later use git in this folder: you review the commands)");

  if (has("own-mac") || has("all")) lines.push("shell access: own-mac (owner granted at launch): treat this as NO FENCE. Commands can start code outside the fence: they can open apps and send Apple Events (an app they open can run anything as you), and reach local sockets");

  return lines;
}
