/**
 * "Ask before leaving the folder": does a tool call reach outside the folder the chat was opened on?
 *
 * The file tools (read_file, write_file, edit_file, file_glob_search, grep_search) carry a `path`: that
 * one is checked exactly (relative paths are resolved against the folder, `~` against the home folder,
 * `..` is followed). The shell tool carries a free-text command: it is only scanned for paths that are
 * obvious (`/abs/path`, `~/x`, `$HOME`, `../x`) so the card can ask first. A shell command can still name a
 * place in ways this cannot see (a variable, a script it runs, `cd`): that is why this scan is not the fence.
 * The fence is the sandbox the store runs the command in (POST /api/shell/run), which stops writes outside
 * the chat's folders and the folders approved for that call; reads are not fenced.
 * Symbolic links are not followed: the check is on the written path. This is a FIRST FILTER, not the authority: the chat store's folder guard
 * (folderguard.py) follows links and the real case, and a call it does not answer is refused (the app's guard-verdict.ts).
 *
 * Folders the assistant itself needs (its working notes, the saved episodes) are passed as extra roots.
 */

import { isRecord, tryParseJson, type JsonObject } from './json.js';

/**
 * A tool call's arguments as text: the object, or null when they are not one (nothing to judge then). JSON `null` is the one odd input the app has always
 * thrown on (its code read `.path` of it, before the tool's try block, stores/agentic/index.svelte.ts executeTool), when the tool is one that reads its
 * arguments (`reads`); a tool that does not never looked, and still does not.
 */
function parseArgs(argsJson: string, reads: boolean): JsonObject | null {
	const parsed = tryParseJson(argsJson || '{}');

	if (parsed === null && reads && (argsJson || '{}').trim() === 'null') throw new TypeError("Cannot read properties of null (reading 'path')");

	return parsed !== null && isRecord(parsed) ? parsed : null;
}

export interface FolderScope {
	/** The folder the chat was opened on. */
	folder: string;
	/** Other places that are fine to touch without asking. */
	extraRoots: string[];
	home: string | null;
}

const FILE_TOOLS = new Set(['read_file', 'write_file', 'edit_file', 'file_glob_search', 'grep_search']);
const SHELL_TOOLS = new Set(['exec_shell_command']);
const HARMLESS = /^\/dev\/(?:null|stdin|stdout|stderr|tty|zero|urandom)$/;

/** macOS shows /var, /tmp and /etc as /private/var ... for the same place: make them one. */
function canonical(path: string): string {
	return path.replace(/^\/private(?=\/(?:var|tmp|etc)(?:\/|$))/, '');
}

export function normalizeFolderPath(path: string, base: string, home: string | null): string {
	let p = path.trim();

	if (p === '~' || p.startsWith('~/')) p = (home ?? '~') + p.slice(1);
	else if (p === '$HOME' || p.startsWith('$HOME/')) p = (home ?? '$HOME') + p.slice(5);
	else if (p === '${HOME}' || p.startsWith('${HOME}/')) p = (home ?? '${HOME}') + p.slice(7);

	if (!p.startsWith('/')) p = `${base.replace(/\/+$/, '')}/${p}`;

	const out: string[] = [];

	for (const part of p.split('/')) {
		if (part === '' || part === '.') continue;

		if (part === '..') out.pop();
		else out.push(part);
	}

	return canonical('/' + out.join('/'));
}

export function isInside(path: string, root: string): boolean {
	const p = canonical(path);
	const r = canonical(root).replace(/\/+$/, '');

	return p === r || p.startsWith(r + '/');
}

// Words that start a path in a command: /abs, ~, $HOME, ${HOME}, .. (not the // of a web address)
const SHELL_PATH = /(?:^|[\s"'=;|&(<>])((?:\$\{HOME\}|\$HOME|~|\.\.|\/)[^\s"';|&)<>]*)/g;
// The data folder named with no anchor (`cd ~ && cat .margin/chats.db`): judged as if it were under home. Same pattern in store/src/chatstore/folderguard.py.
const BARE_DATA_NAME = /(?:^|[\s"'=;|&(<>])((?:\.\/)?\.(?:margin|llama-ui-lab)(?:\/[^\s"';|&)<>]*)?)(?=$|[\s"';|&)<>])/gi;
// The body of `cat >> f <<'EOF' ... EOF` (or tee): text written to a file, not words the shell runs. Only a plain writer when the delimiter is quoted and nothing on the
// command line pipes it on or substitutes; `bash <<EOF`, a pipe to a shell, an unquoted delimiter stay scanned in full. Same pattern in store/src/chatstore/folderguard.py.
const FILE_HEREDOC = /(?:^|[\n;&])[ \t]*(?:cat|tee)\b[^\n<|`$]*<<-?[ \t]*(['"])(\w+)\1[^\n|`$]*\n.*?\n[ \t]*\2[ \t]*(?=\n|$)/gs;
const QUOTED_HOME = /(["'])(\$\{HOME\}|\$HOME)\1(?=\/|\s|$)/g;

/**
 * The path words a shell command names, as the scan reads them. A WARNING for the ask card and the early block, never the fence (the kernel rule the
 * command runs under is). It cannot see variables, scripts, `eval` or a program that opens the file itself. Shared test vectors with the store's copy:
 * store/tests/vectors/shell-scan.json.
 */
export function shellPaths(command: string): string[] {
	const scanned = command.replace(FILE_HEREDOC, (whole) => whole.split('\n', 1)[0]); // the file's contents are data: keep the command line, drop the body
	const text = scanned.replace(QUOTED_HOME, '$2'); // "$HOME"/.margin reads as one path
	const found = [...text.matchAll(SHELL_PATH)]
		.map((m) => m[1])
		.filter((token) => token === '..' || token.startsWith('../') || !token.startsWith('..'))
		.map((token) => (/^\/\/[^/]/.test(token) ? token.slice(1) : token)) // //Users/x is /Users/x
		.filter((token) => !(/^\/+$/.test(token) && token.length > 1));
	const bare = [...text.matchAll(BARE_DATA_NAME)].map((m) => `~/${m[1].replace(/^\.\//, '')}`);

	return [...found, ...bare];
}

/** The absolute paths a tool call would reach outside the folder (empty: nothing to ask about). */
export function outsidePaths(toolName: string, argsJson: string, scope: FolderScope): string[] {
	const args = parseArgs(argsJson, FILE_TOOLS.has(toolName) || SHELL_TOOLS.has(toolName));

	if (args === null) return [];

	const candidates: string[] = [];

	if (FILE_TOOLS.has(toolName)) {
		if (typeof args.path === 'string' && args.path.trim()) candidates.push(args.path);
	} else if (SHELL_TOOLS.has(toolName)) {
		if (typeof args.command === 'string') candidates.push(...shellPaths(args.command));
	} else {
		return [];
	}

	const roots = [scope.folder, ...scope.extraRoots];
	const outside = candidates
		.map((c) => normalizeFolderPath(c, scope.folder, scope.home))
		.filter((p) => !HARMLESS.test(p) && !roots.some((root) => isInside(p, root)));

	return [...new Set(outside)];
}


/**
 * The chat store keeps every chat (the database, the saved text of every chat, every workspace's notes). A chat
 * must only reach its own: the person's `me/`, this chat's folder and its own workspace's notes. WHICH paths those are is
 * the store's to say (its folder guard's allowed list, `GET /api/memory?conv=`): this page builds no path inside the store
 * folder. Everything else under the store folder is blocked outright (no card, no "allow"),
 * whether or not a folder is open. A search that starts above the store folder (the home folder, /) is
 * blocked too, because it would walk into it. The shell is only scanned for obvious paths and for the
 * store's local web address, so for the shell this is a warning and not a fence.
 */
export interface PrivateScope {
	/** The chat store's folder (~/.margin). */
	dataDir: string;
	/** Other names the same folder answers to (the store says them: `~/.llama-ui-lab` is a link to `~/.margin`). Paths under them count as inside. */
	aliases?: string[];
	/** What this chat may touch inside it: the store's own list for this chat. Empty means nothing (the store has not said yet). */
	allowed: string[];
	/** The folder the chat was opened on, for relative paths (null: none). */
	folder: string | null;
	home: string | null;
	/** The store's local web address as host:port, e.g. 127.0.0.1:8124. A client with no shell may leave it out. */
	storeAddress?: string;
}

const SEARCH_TOOLS = new Set(['file_glob_search', 'grep_search']);

/**
 * Upper/lower case folded for the private check only (never for `outsidePaths`, which just decides whether to show a card): on macOS `~/.MARGIN` is the
 * store folder. Characters whose lower case has another length are kept, so offsets stay the same.
 */
function fold(text: string): string {
	return [...text].map((c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');
}

function isInsideFolded(path: string, root: string): boolean {
	return isInside(fold(path), fold(root));
}

/** A path under one of the folder's other names, written as the same path under the folder's main name. */
function underDataDir(p: string, scope: PrivateScope): string {
	const alias = (scope.aliases ?? []).find((a) => isInsideFolded(p, a));

	return alias === undefined ? p : scope.dataDir + p.slice(alias.length);
}

export function blockedPrivatePaths(toolName: string, argsJson: string, scope: PrivateScope): string[] {
	const args = parseArgs(argsJson, FILE_TOOLS.has(toolName) || SHELL_TOOLS.has(toolName));

	if (args === null) return [];

	const base = scope.folder ?? '/';
	const blocked: string[] = [];
	const check = (raw: string, isSearch: boolean) => {
		const p = underDataDir(normalizeFolderPath(raw, base, scope.home), scope);
		const inside = isInsideFolded(p, scope.dataDir);
		const above = isSearch && isInsideFolded(scope.dataDir, p);

		if ((inside && !scope.allowed.some((root) => isInsideFolded(p, root))) || above) blocked.push(p);
	};

	if (FILE_TOOLS.has(toolName)) {
		// a search with no path starts in the folder, which is not above the store folder
		if (typeof args.path === 'string' && args.path.trim()) check(args.path, SEARCH_TOOLS.has(toolName));
	} else if (SHELL_TOOLS.has(toolName) && typeof args.command === 'string') {
		for (const token of shellPaths(args.command)) check(token, false);

		// the approval key and the desktop app's own program: a shell has no business starting or reading them
		if (/\belectron\b|Electron\.app|--inspect|--remote-debugging|\bsecurity\b|margin-google|schedule-approver|approver\.json/i.test(args.command)) {
			blocked.push('the desktop app, its key store or the approval key');
		}

		const address = scope.storeAddress ?? '';
		const port = address.split(':').pop() ?? '';

		if (port && new RegExp(`(?:127\\.0\\.0\\.1|localhost|0\\.0\\.0\\.0|\\[::1\\]):${port}\\b`).test(args.command)) {
			blocked.push(`the chat store at ${address}`);
		}
	}

	return [...new Set(blocked)];
}
