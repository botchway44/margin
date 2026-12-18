/**
 * The two checks that look where the DISK leads a path, not only what it looks like (links followed, the real case). The app's page cannot do that
 * (the store's folder guard does it for the app), so the disk is a port: margin-cli fills it from `node:fs`, the app leaves it out and gets exactly
 * the typed-path rule of folder-scope.ts.
 */
import { blockedPrivatePaths, isInside, normalizeFolderPath, type PrivateScope } from './folder-scope.js';

export interface PathResolver {
	/** The real path, with the real case, links followed as far as the path exists. */
	real(path: string): string;
	/** Where a tool's path really leads, walked as the operating system walks it (`link/..` is above what the link points to). */
	realWalk(raw: string, base: string, home: string | null): string;
	/** True when a link anywhere under `dir` leads into, or to a folder that holds, one of `roots`. */
	treeLeadsInto(dir: string, roots: readonly string[]): boolean;
}

const SEARCH_TOOLS = new Set(['file_glob_search', 'grep_search']);
/** The file tools a headless client can run, read or write. */
const FILE_TOOLS_ALL = new Set(['read_file', 'file_glob_search', 'grep_search', 'write_file', 'edit_file']);

/**
 * The store's private paths for a file call, judged on the typed path AND where the disk leads it (a link in the opened folder into the store's folder).
 * Without a resolver this is the app's rule, call for call.
 */
export function blockedPrivatePathsResolved(toolName: string, path: string | undefined, scope: PrivateScope, resolver: PathResolver | null): string[] {
	// no store folder known: nothing to be private (an empty root would contain every path)
	if (!scope.dataDir) return [];

	const typed = blockedPrivatePaths(toolName, JSON.stringify(path === undefined ? {} : { path }), scope);

	if (resolver === null) return typed;

	const led = resolver.realWalk(path ?? '.', scope.folder ?? '/', scope.home);

	return [...new Set([...typed, ...blockedPrivatePaths(toolName, JSON.stringify({ path: led }), scope)])];
}

export interface LiveScope {
	folder: string | null;
	home: string | null;
	/** The owner's live folders. */
	live: readonly string[];
}

/**
 * The owner's own Margin data (the live folders) is never reachable by a file tool, whatever the path says and whether or not a folder is open: a headless
 * run's store is a throwaway one, so the block on ITS folder does not cover them. A path inside a live folder is blocked, and so is a search that starts
 * above one (it would walk into it).
 */
export function blockedLivePaths(toolName: string, args: { path?: string }, scope: LiveScope, resolver: PathResolver): string[] {
	if (!FILE_TOOLS_ALL.has(toolName)) return [];

	const raw = args.path;
	const base = scope.folder ?? '/';
	const text = typeof raw === 'string' && raw.trim() ? raw : '.';
	// the typed path AND where the disk leads it (links followed, real case): either one in a live folder is enough
	const typed = normalizeFolderPath(text, base, scope.home);
	const led = resolver.realWalk(text, base, scope.home);
	const search = SEARCH_TOOLS.has(toolName);
	const roots = scope.live.flatMap((root) => [root, resolver.real(root)]);
	const hit = (p: string) => roots.some((root) => isInside(p, root) || (search && isInside(root, p)));

	if (hit(typed) || hit(led)) return [led];

	// a search follows links: a harmless folder can hold a link into a live one
	return search && resolver.treeLeadsInto(led, scope.live) ? [led] : [];
}
