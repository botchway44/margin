// The rule that no run touches the owner's live Margin: never the live ports (8123 model + page, 8124 chat store), never the live data folders.
// The same rule as desktop/test/helpers/guard.mjs (LIVE_PORTS, liveFolders, inside).
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";

/** The ports of the owner's live Margin: the model and page (8123), the chat store (8124), the trace viewer (6026) and the local browser's page (8888; store/src/chatstore/browser/local_guard.py). */
export const LIVE_PORTS: readonly number[] = [8123, 8124, 6026, 8888];

export class LiveRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveRefusal";
  }
}

/** The real path: links followed as far as the path exists (a folder that is not made yet is judged by where its nearest existing parent really is). */
function real(path: string): string {
  const full = resolve(path);

  try {
    return realpathSync(full);
  } catch {
    const parent = dirname(full);

    return parent === full ? full : join(real(parent), basename(full));
  }
}

function inside(child: string, parent: string): boolean {
  const c = real(child);
  const p = real(parent);

  return c === p || c.startsWith(p + sep);
}

/** Folders a run must never use as its data folder or home (the live ones). */
export function liveFolders(home: string = homedir()): string[] {
  return [
    join(home, ".margin"),
    join(home, ".llama-ui-lab"),
    join(home, "Library", "Application Support", "Margin"),
    join(home, "Library", "Application Support", "llama-chat-desktop"),
    join(home, "Library", "Application Support", "Llama Chat"),
    join(home, "Library", "Application Support", "llama-ui-lab"),
  ];
}

export function portOf(url: string): number | null {
  try {
    const parsed = new URL(url);

    return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  } catch {
    return null;
  }
}

/** Throws when `url` is a live port. `what` names it in the message. */
export function refuseLiveUrl(url: string, what: string): void {
  const port = portOf(url);

  if (port !== null && LIVE_PORTS.includes(port)) {
    throw new LiveRefusal(`${what} ${url} is a live port (${LIVE_PORTS.join(" and ")}): margin-cli only runs against a throwaway stack`);
  }
}

export function refuseLivePort(port: number): void {
  if (LIVE_PORTS.includes(port)) throw new LiveRefusal(`port ${port} is a live port (${LIVE_PORTS.join(" and ")})`);
}

/** True when `child` is `parent` or lies inside it (links followed where the path exists). */
export function isInsideFolder(child: string, parent: string): boolean {
  return inside(child, parent);
}

/** Throws when `folder` is, or lies inside, one of `folders` (the live ones). */
export function refuseInside(folder: string, what: string, folders: readonly string[]): void {
  if (folders.some((live) => inside(folder, live))) throw new LiveRefusal(`${what} ${folder} is a live folder`);
}

/** Throws when `folder` is, or lies inside, a live folder of `home`. */
export function refuseLiveFolder(folder: string, what: string, home: string = homedir()): void {
  refuseInside(folder, what, liveFolders(home));
}
