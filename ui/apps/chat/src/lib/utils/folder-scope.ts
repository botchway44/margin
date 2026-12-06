/**
 * "Ask before leaving the folder": does a tool call reach outside the folder the chat was opened on?
 *
 * The file tools (read_file, write_file, edit_file, file_glob_search, grep_search) carry a `path`: that
 * one is checked exactly (relative paths are resolved against the folder, `~` against the home folder,
 * `..` is followed). The shell tool carries a free-text command: it is only scanned for paths that are
 * obvious (`/abs/path`, `~/x`, `$HOME`, `../x`). A shell command can still reach outside in ways this
 * cannot see (a variable, a script it runs, `cd`), so for the shell this is a warning, not a fence.
 * Symbolic links are not followed: the check is on the written path.
 *
 * Folders the assistant itself needs (its working notes, the saved episodes) are passed as extra roots.
 */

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

export function normalizePath(path: string, base: string, home: string | null): string {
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

function shellPaths(command: string): string[] {
	return [...command.matchAll(SHELL_PATH)]
		.map((m) => m[1])
		.filter((token) => token === '..' || token.startsWith('../') || !token.startsWith('..'))
		.filter((token) => !(token.startsWith('//') || /^\/+$/.test(token) && token.length > 1));
}

/** The absolute paths a tool call would reach outside the folder (empty: nothing to ask about). */
export function outsidePaths(toolName: string, argsJson: string, scope: FolderScope): string[] {
	let args: Record<string, unknown>;

	try {
		args = JSON.parse(argsJson || '{}') as Record<string, unknown>;
	} catch {
		return [];
	}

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
		.map((c) => normalizePath(c, scope.folder, scope.home))
		.filter((p) => !HARMLESS.test(p) && !roots.some((root) => isInside(p, root)));

	return [...new Set(outside)];
}
