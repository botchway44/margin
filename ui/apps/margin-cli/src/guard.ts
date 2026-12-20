// The rule that no run touches the owner's live Margin: never the live ports (8123 model + page, 8124 chat store), never the live data folders.
// The same rule as desktop/test/helpers/guard.mjs (LIVE_PORTS, liveFolders, inside).
import type { PathResolver } from "@margin/agent-core";
import { readdirSync, realpathSync } from "node:fs";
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

/**
 * The real path, with the real case: links followed as far as the path exists, and the case the disk keeps (this Mac's disk ignores case, so `.MARGIN` is
 * `.margin`). A folder that is not made yet is judged by where its nearest existing parent really is.
 */
export function real(path: string): string {
  const full = resolve(path);

  try {
    return realpathSync.native(full);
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

/** The port of the owner's live model server. The model is the one shared main model, so a model URL may use it; the store, the data folders and the other live ports stay refused. */
export const LIVE_MODEL_PORT = 8123;

/** The model URL of `ask`: like every URL, except that the shared live model port is allowed. */
export function refuseLiveModelUrl(url: string): void {
  if (portOf(url) === LIVE_MODEL_PORT) return;

  refuseLiveUrl(url, "the model");
}

/** The hosts a chat store answers on (the store itself only answers these Host names): a loopback address over plain http. Nothing else is read, and there is no override. */
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "localhost", "[::1]"];

/**
 * Throws when `url` is not a bare `http://127.0.0.1|localhost|[::1][:port]`: no account, not https, no path, query or hash (a path could steer a request to another
 * route, and the parts after `\` or `@` are where an address is made to look local). A remote address is never a chat store. The message names the host only.
 */
export function refuseNonLoopback(url: string): void {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    throw new LiveRefusal("the store address is not a web address");
  }

  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.includes(parsed.hostname) && (parsed.username !== "" || parsed.password !== "")) throw new LiveRefusal("a store address with an account in it is not read: give just the host and port");

  if (parsed.protocol !== "http:" || !LOOPBACK_HOSTS.includes(parsed.hostname)) {
    throw new LiveRefusal(`the store address (host ${JSON.stringify(parsed.host)}) is not a local one: chats only reads http://127.0.0.1, http://localhost or http://[::1]`);
  }

  if ((parsed.pathname !== "/" && parsed.pathname !== "") || parsed.search !== "" || parsed.hash !== "") throw new LiveRefusal(`the store address (host ${JSON.stringify(parsed.host)}) must be just the host and port: no path, query or fragment`);
}

const LIVE_STORE_PORT = 8124;
/** What a page token looks like (urlsafe text): nothing else is ever put in a header, so no error from a header can carry odd text. */
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,128}$/;

/** The key only `issueLiveStoreGrant` holds: a grant cannot be made without it, so the class cannot be built from anywhere else. */
const GRANT_KEY = Symbol("chat-only key");

/**
 * Permission, carried in this process only, to talk to the owner's live chat store at ONE exact address with the page token read from its data folder. It is
 * issued by the `chat` command alone (`issueLiveStoreGrant`), travels on `CliDeps` to the turns `chat` runs, and is honoured by `StoreHttp` for the URL it
 * names and no other. No flag, variable or argument makes one: `ask`, `stack`, `seed`, `ingest` and `consolidate` typed on a command line never have one, so
 * the benchmark and test paths cannot reach the live store.
 */
export class LiveStoreGrant {
  readonly url: string;
  readonly #token: string;

  constructor(key: symbol, url: string, token: string) {
    if (key !== GRANT_KEY) throw new LiveRefusal("a live-store grant is only issued by the chat command");

    this.url = url;
    this.#token = token;
  }

  /** True for a real grant (made by `issueLiveStoreGrant`), not an object that only has the same methods or a copy of the prototype: the private field is the brand. */
  static is(grant: LiveStoreGrant): boolean {
    return #token in grant;
  }

  /** True for the exact address this grant names (the same text, no trailing slash): another spelling or another port is not opened. */
  opens(url: string): boolean {
    return url.replace(/\/+$/, "") === this.url;
  }

  /** The page token. Only the store client reads it, to put it in the one header of the routes that need it. */
  token(): string {
    return this.#token;
  }

  /** Never the token: a grant that is printed or serialised shows only where it points. */
  toJSON(): { url: string } {
    return { url: this.url };
  }
}

/** The one way to make a grant. Only `chat-command.ts` calls it. A remote or odd address, or an empty token, is refused. */
export function issueLiveStoreGrant(url: string, token: string): LiveStoreGrant {
  refuseNonLoopback(url);

  // the store's own port only: the model (8123), the trace viewer (6026) and the local browser (8888) are never given the token
  const port = portOf(url);

  if (port !== null && port !== LIVE_STORE_PORT && LIVE_PORTS.includes(port)) throw new LiveRefusal(`${url} is another live service (port ${port}), not the chat store: it is never given the page token`);

  if (!TOKEN_SHAPE.test(token)) throw new LiveRefusal("a live-store grant needs the page token (letters, digits, - and _, 16 to 128 characters)");

  return new LiveStoreGrant(GRANT_KEY, url.replace(/\/+$/, ""), token);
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

/**
 * The trace WRITER's check for a trace file. Like every path it is refused inside a live folder, with ONE exception: the CLI's own trace folder
 * (`traces`, <data folder>/traces) and anything below it. The model's tools never get this exception: they judge against `live` alone.
 */
export function refuseTracePath(file: string, what: string, live: readonly string[], traces: string): void {
  if (inside(file, traces)) return;

  refuseInside(dirname(file), what, live);
}

/** Throws when `folder` is, or lies inside, a live folder of `home`. */
export function refuseLiveFolder(folder: string, what: string, home: string = homedir()): void {
  refuseInside(folder, what, liveFolders(home));
}

/**
 * The working folder of a chat (the folder the file tools run in with no card): never the home folder or the filesystem root (the store's own rule for what
 * can be attached to a project), never a live folder, and never a folder that holds one (a search from it would walk into it).
 */
export function refuseWorkingFolder(folder: string, what: string, live: readonly string[], home: string | null): void {
  const path = real(folder);

  if (path === "/" || (home !== null && path === real(home))) throw new LiveRefusal(`${what} ${folder} is ${path === "/" ? "the filesystem root" : "the home folder"}: name a folder of the project`);

  for (const root of live) {
    if (inside(folder, root) || inside(root, folder)) throw new LiveRefusal(`${what} ${folder} is, holds or lies in a live folder (${root})`);
  }
}

/**
 * Where a tool's path really leads, as the operating system walks it: from `base`, each part in turn, links followed at every step (so `link/..` is the
 * folder ABOVE what the link points to, not the folder above the link), `~` and `$HOME` taken as the home folder. The real case is kept.
 */
export function realWalk(raw: string, base: string, home: string | null): string {
  let text = raw.trim();

  if (home !== null) {
    if (text === "~" || text.startsWith("~/")) text = home + text.slice(1);
    else if (text === "$HOME" || text.startsWith("$HOME/")) text = home + text.slice(5);
    else if (text === "${HOME}" || text.startsWith("${HOME}/")) text = home + text.slice(7);
  }

  let current = real(text.startsWith("/") ? "/" : base);

  for (const part of text.split("/")) {
    if (part === "" || part === ".") continue;

    current = part === ".." ? dirname(current) : real(join(current, part));
  }

  return current;
}

/**
 * True when a link anywhere under `dir` leads into, or to a folder that holds, one of `roots` (the live folders). A search from `dir` follows links, so
 * the folder it starts in can be harmless and the tree under it is not. Links are checked, not followed; the walk is bounded (a tree bigger than the
 * bound is refused: it cannot be shown clean).
 */
export function treeLeadsInto(dir: string, roots: readonly string[], limit = 50_000): boolean {
  const live = roots.flatMap((root) => [root, real(root)]);
  const pending = [real(dir)];
  let seen = 0;

  while (pending.length > 0) {
    const here = pending.pop() ?? "";
    let entries;

    try {
      entries = readdirSync(here, { withFileTypes: true });
    } catch {
      continue; // unreadable: the tool cannot read it either
    }

    for (const entry of entries) {
      if (++seen > limit) return true;

      const path = join(here, entry.name);

      if (entry.isSymbolicLink()) {
        const target = real(path);

        if (live.some((root) => inside(target, root) || inside(root, target))) return true;
      } else if (entry.isDirectory()) {
        pending.push(path);
      }
    }
  }

  return false;
}

/** Where the disk leads a path, for the shared private-path and live-folder checks (@margin/agent-core `PathResolver`). */
export const fsPaths: PathResolver = { real, realWalk, treeLeadsInto: (dir, roots) => treeLeadsInto(dir, roots) };
