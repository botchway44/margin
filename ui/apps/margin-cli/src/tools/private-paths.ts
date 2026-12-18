// The chat store keeps every chat, so a run may only reach its own files inside the store folder. A NARROWED COPY of the file-tool half of
// ui/apps/chat/src/lib/utils/folder-scope.ts (normalizePath, isInside, blockedPrivatePaths): same decisions for read_file, grep_search and
// file_glob_search. The shell half is left out, margin-cli has no shell. tests/unit/private-paths.test.ts runs both with the same inputs, so a
// change to the app's rule turns that test red.

export interface PrivateScope {
  /** The chat store's folder (~/.margin). */
  dataDir: string;
  /** Other names the same folder answers to. */
  aliases?: string[];
  /** What this chat may touch inside it (the store's own list: `GET /api/memory?conv=` -> allowed). */
  allowed: string[];
  /** The folder the chat was opened on, for relative paths (null: none). */
  folder: string | null;
  home: string | null;
}

const FILE_TOOLS = new Set(["read_file", "file_glob_search", "grep_search"]);
const SEARCH_TOOLS = new Set(["file_glob_search", "grep_search"]);

/** macOS shows /var, /tmp and /etc as /private/var ... for the same place: make them one. */
function canonical(path: string): string {
  return path.replace(/^\/private(?=\/(?:var|tmp|etc)(?:\/|$))/, "");
}

export function normalizePath(path: string, base: string, home: string | null): string {
  let p = path.trim();

  if (p === "~" || p.startsWith("~/")) p = (home ?? "~") + p.slice(1);
  else if (p === "$HOME" || p.startsWith("$HOME/")) p = (home ?? "$HOME") + p.slice(5);
  else if (p === "${HOME}" || p.startsWith("${HOME}/")) p = (home ?? "${HOME}") + p.slice(7);

  if (!p.startsWith("/")) p = `${base.replace(/\/+$/, "")}/${p}`;

  const out: string[] = [];

  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;

    if (part === "..") out.pop();
    else out.push(part);
  }

  return canonical("/" + out.join("/"));
}

export function isInside(path: string, root: string): boolean {
  const p = canonical(path);
  const r = canonical(root).replace(/\/+$/, "");

  return p === r || p.startsWith(r + "/");
}

/** A path under one of the folder's other names, written as the same path under the folder's main name. */
function underDataDir(p: string, scope: PrivateScope): string {
  const alias = (scope.aliases ?? []).find((a) => isInside(p, a));

  return alias === undefined ? p : scope.dataDir + p.slice(alias.length);
}

/** The paths of a file-tool call that lie in the store folder and are not this chat's own (empty: the call may go on). */
export function blockedPrivatePaths(toolName: string, args: { path?: string }, scope: PrivateScope): string[] {
  if (!FILE_TOOLS.has(toolName)) return [];

  const raw = args.path;

  // a search with no path starts in the folder, which is not above the store folder
  if (typeof raw !== "string" || !raw.trim()) return [];

  const p = underDataDir(normalizePath(raw, scope.folder ?? "/", scope.home), scope);
  const inside = isInside(p, scope.dataDir);
  const above = SEARCH_TOOLS.has(toolName) && isInside(scope.dataDir, p);

  return (inside && !scope.allowed.some((root) => isInside(p, root))) || above ? [p] : [];
}

/** The file tools margin-cli can run, read or write. */
const FILE_TOOLS_ALL = new Set(["read_file", "file_glob_search", "grep_search", "write_file", "edit_file"]);

/**
 * The owner's own Margin data (the live folders `stack` refuses) is never reachable by a file tool, whatever the path says and whether or not a folder
 * is open: this run's store is a throwaway one, so the block on ITS folder does not cover them. A path inside a live folder is blocked, and so is a
 * search that starts above one (it would walk into it).
 */
export function blockedLivePaths(toolName: string, args: { path?: string }, scope: { folder: string | null; home: string | null; live: readonly string[] }): string[] {
  if (!FILE_TOOLS_ALL.has(toolName)) return [];

  const raw = args.path;
  const base = scope.folder ?? "/";
  const p = typeof raw === "string" && raw.trim() ? normalizePath(raw, base, scope.home) : normalizePath(".", base, scope.home);
  const search = SEARCH_TOOLS.has(toolName);

  return scope.live.filter((root) => isInside(p, root) || (search && isInside(root, p))).length ? [p] : [];
}
