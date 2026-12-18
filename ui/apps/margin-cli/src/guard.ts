// The rule that no run touches the owner's live Margin: never the live ports (8123 model + page, 8124 chat store), never the live data folders.
// The same rule as desktop/test/helpers/guard.mjs (LIVE_PORTS, liveFolders, inside).
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";

export const LIVE_PORTS: readonly number[] = [8123, 8124];

export class LiveRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveRefusal";
  }
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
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

/** Throws when `folder` is, or lies inside, a live folder. */
export function refuseLiveFolder(folder: string, what: string, home: string = homedir()): void {
  if (liveFolders(home).some((live) => inside(folder, live))) throw new LiveRefusal(`${what} ${folder} is a live folder`);
}
