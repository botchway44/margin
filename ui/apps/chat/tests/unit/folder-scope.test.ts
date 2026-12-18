import { isInside, normalizePath, outsidePaths, type FolderScope } from '#lib/utils/folder-scope.ts';
import { describe, expect, it } from 'vitest';

const scope: FolderScope = {
	extraRoots: ['/Users/me/.llama-ui-lab/workspaces/proj-1234', '/Users/me/.llama-ui-lab/episodes/conv-1'],
	folder: '/Users/me/code/proj',
	home: '/Users/me'
};
const check = (tool: string, args: object) => outsidePaths(tool, JSON.stringify(args), scope);

describe('normalizePath', () => {
	it('resolves relative paths, ~, $HOME and .. lexically', () => {
		expect(normalizePath('src/a.ts', '/w/p', '/Users/me')).toBe('/w/p/src/a.ts');
		expect(normalizePath('~/x', '/w/p', '/Users/me')).toBe('/Users/me/x');
		expect(normalizePath('$HOME/x', '/w/p', '/Users/me')).toBe('/Users/me/x');
		expect(normalizePath('../other/f', '/w/p', '/Users/me')).toBe('/w/other/f');
		expect(normalizePath('/a/b/../c/./d', '/w/p', null)).toBe('/a/c/d');
		expect(normalizePath('../../../../..', '/w/p', null)).toBe('/');
	});

	it('treats /private/var and /var as the same place (macOS)', () => {
		expect(normalizePath('/private/var/folders/x', '/', null)).toBe('/var/folders/x');
		expect(isInside('/var/folders/x/f', '/private/var/folders/x')).toBe(true);
	});
});

describe('isInside', () => {
	it('is true for the folder itself and what is under it, never for a neighbour with the same start', () => {
		expect(isInside('/a/proj', '/a/proj')).toBe(true);
		expect(isInside('/a/proj/src/x', '/a/proj')).toBe(true);
		expect(isInside('/a/proj-other/x', '/a/proj')).toBe(false);
		expect(isInside('/a', '/a/proj')).toBe(false);
	});
});

describe('file tools', () => {
	it('allow paths inside the folder, relative or absolute', () => {
		expect(check('read_file', { path: 'src/main.ts' })).toEqual([]);
		expect(check('write_file', { path: '/Users/me/code/proj/notes.md', content: 'x' })).toEqual([]);
		expect(check('edit_file', { path: './a.ts', edits: [] })).toEqual([]);
		expect(check('grep_search', { pattern: 'x' })).toEqual([]); // no path means the folder
		expect(check('file_glob_search', { path: 'src' })).toEqual([]);
	});

	it('report an absolute path outside, a .. escape, and a path under the home folder', () => {
		expect(check('read_file', { path: '/etc/passwd' })).toEqual(['/etc/passwd']);
		expect(check('write_file', { path: '../other/x.txt', content: '' })).toEqual(['/Users/me/code/other/x.txt']);
		expect(check('read_file', { path: '~/.ssh/id_rsa' })).toEqual(['/Users/me/.ssh/id_rsa']);
		expect(check('file_glob_search', { path: '/Users/me' })).toEqual(['/Users/me']);
		expect(check('grep_search', { pattern: 'x', path: '..' })).toEqual(['/Users/me/code']);
	});

	it('a path that only starts like the folder is outside', () => {
		expect(check('read_file', { path: '/Users/me/code/proj-secrets/key' })).toEqual(['/Users/me/code/proj-secrets/key']);
	});

	it('let the assistant use its own notes and episode folders', () => {
		expect(check('write_file', { path: '/Users/me/.llama-ui-lab/workspaces/proj-1234/NOTES.md', content: 'x' })).toEqual([]);
		expect(check('read_file', { path: '/Users/me/.llama-ui-lab/episodes/conv-1/episode-01.transcript.md' })).toEqual([]);
		// but not another chat's episodes, or the database next to them
		expect(check('read_file', { path: '/Users/me/.llama-ui-lab/episodes/conv-2/episode-01.transcript.md' })).toHaveLength(1);
		expect(check('read_file', { path: '/Users/me/.llama-ui-lab/chats.db' })).toHaveLength(1);
	});
});

describe('shell tool', () => {
	it('stays quiet for commands that use only the folder', () => {
		expect(check('exec_shell_command', { command: 'ls -la && uv run pytest tests/ -q' })).toEqual([]);
		expect(check('exec_shell_command', { command: 'cat ./README.md | head -5 > /dev/null' })).toEqual([]);
		expect(check('exec_shell_command', { command: 'curl -s https://example.com/a/b' })).toEqual([]);
		expect(check('exec_shell_command', { command: 'git commit -m "fix: a/b"' })).toEqual([]);
	});

	it('warns on obvious paths outside', () => {
		expect(check('exec_shell_command', { command: 'cat /etc/hosts' })).toEqual(['/etc/hosts']);
		expect(check('exec_shell_command', { command: 'rm -rf ~/Documents' })).toEqual(['/Users/me/Documents']);
		expect(check('exec_shell_command', { command: 'ls $HOME/.ssh' })).toEqual(['/Users/me/.ssh']);
		expect(check('exec_shell_command', { command: 'cp secret ../elsewhere/' })).toEqual(['/Users/me/code/elsewhere']);
		expect(check('exec_shell_command', { command: 'tar -czf /tmp/x.tgz . && ls --dir=/var/log' })).toEqual(['/tmp/x.tgz', '/var/log']);
	});

	it('flags cd .. but is a warning and not a fence: a path built at run time is not seen', () => {
		expect(check('exec_shell_command', { command: 'cd .. && cat secret' })).toEqual(['/Users/me/code']);
		// the shell works the folder out itself, so there is no path in the text to find
		expect(check('exec_shell_command', { command: 'cd "$(dirname "$PWD")" && cat secret' })).toEqual([]);
		expect(check('exec_shell_command', { command: 'python3 -c "import os; print(open(os.path.expanduser(chr(126)+chr(47)+\'x\')).read())"' })).toEqual([]);
	});
});

describe('everything else', () => {
	it('is not checked: other tools, bad json, missing fields', () => {
		expect(check('get_info', {})).toEqual([]);
		expect(check('some_mcp_tool', { path: '/etc/passwd' })).toEqual([]);
		expect(outsidePaths('read_file', 'not json', scope)).toEqual([]);
		expect(check('read_file', {})).toEqual([]);
		expect(check('read_file', { path: 5 })).toEqual([]);
	});
});

describe('private files of the chat store', async () => {
	const { blockedPrivatePaths } = await import('#lib/utils/folder-scope.ts');
	const priv = {
		allowed: [
			'/Users/me/.llama-ui-lab/episodes/conv-1',
			'/Users/me/.llama-ui-lab/workspaces/proj-1234',
			'/Users/me/.llama-ui-lab/memory/rules.md',
			'/Users/me/.llama-ui-lab/memory/progress.md'
		],
		dataDir: '/Users/me/.llama-ui-lab',
		folder: '/Users/me/code/proj' as string | null,
		home: '/Users/me',
		storeAddress: '127.0.0.1:8124'
	};
	const blocked = (tool: string, args: object, s = priv) => blockedPrivatePaths(tool, JSON.stringify(args), s);

	it('lets this chat use its own episodes, its notes and the two notes files', () => {
		expect(blocked('read_file', { path: '/Users/me/.llama-ui-lab/episodes/conv-1/episode-01.transcript.md' })).toEqual([]);
		expect(blocked('write_file', { path: '/Users/me/.llama-ui-lab/workspaces/proj-1234/NOTES.md' })).toEqual([]);
		expect(blocked('edit_file', { path: '/Users/me/.llama-ui-lab/memory/progress.md' })).toEqual([]);
		expect(blocked('read_file', { path: '~/.llama-ui-lab/memory/rules.md' })).toEqual([]);
	});

	it('blocks a shell from starting the desktop app, reading its key store or the approval key', () => {
		for (const command of [
			'node_modules/.bin/electron evil.js',
			'/Applications/Electron.app/Contents/MacOS/Electron --inspect=9229',
			'security find-generic-password -s "Electron Safe Storage" -w',
			'cat ~/Library/Application\\ Support/x/schedule-approver.key',
			'echo {} > approver.json'
		]) {
			expect(blocked('exec_shell_command', { command }), command).toContain('the desktop app, its key store or the approval key');
		}

		expect(blocked('exec_shell_command', { command: 'ls -la && echo electronics are fun' })).toEqual([]);
		expect(blocked('exec_shell_command', { command: 'python3 -m http.server' })).toEqual([]);
	});

	it("blocks another chat's episodes, the database, the other notes and the store's own files", () => {
		expect(blocked('read_file', { path: '/Users/me/.llama-ui-lab/episodes/conv-2/episode-01.transcript.md' })).toHaveLength(1);
		expect(blocked('read_file', { path: '~/.llama-ui-lab/chats.db' })).toEqual(['/Users/me/.llama-ui-lab/chats.db']);
		expect(blocked('read_file', { path: '/Users/me/.llama-ui-lab/workspaces/other-9999/NOTES.md' })).toHaveLength(1);
		expect(blocked('read_file', { path: '/Users/me/.llama-ui-lab/summarizer.json' })).toHaveLength(1);
		expect(blocked('read_file', { path: '/Users/me/.llama-ui-lab/memory/secret.md' })).toHaveLength(1);
	});

	it('blocks the same with no folder open, and with ..', () => {
		const none = { ...priv, folder: null };
		expect(blocked('read_file', { path: '/Users/me/.llama-ui-lab/chats.db' }, none)).toHaveLength(1);
		expect(blocked('read_file', { path: '/Users/me/.llama-ui-lab/episodes/conv-1/../conv-2/x.md' }, none)).toHaveLength(1);
		expect(blocked('read_file', { path: '../../.llama-ui-lab/chats.db' }, { ...priv, folder: '/Users/me/code/proj' })).toEqual(['/Users/me/.llama-ui-lab/chats.db']);
	});

	it('blocks a search that starts above the store folder, not one inside a project', () => {
		expect(blocked('grep_search', { pattern: 'x', path: '~' })).toEqual(['/Users/me']);
		expect(blocked('file_glob_search', { path: '/' })).toEqual(['/']);
		expect(blocked('grep_search', { pattern: 'x', path: '/Users/me/code' })).toEqual([]);
		expect(blocked('grep_search', { pattern: 'x' })).toEqual([]);
		// a read of a file in the home folder is not a search
		expect(blocked('read_file', { path: '~/notes.txt' })).toEqual([]);
	});

	it('flags the shell reaching the store folder or its local web address', () => {
		expect(blocked('exec_shell_command', { command: 'cat ~/.llama-ui-lab/chats.db | head' })).toEqual(['/Users/me/.llama-ui-lab/chats.db']);
		expect(blocked('exec_shell_command', { command: 'sqlite3 $HOME/.llama-ui-lab/chats.db "select 1"' })).toEqual(['/Users/me/.llama-ui-lab/chats.db']);
		expect(blocked('exec_shell_command', { command: 'curl -s http://127.0.0.1:8124/api/messages' })).toEqual(['the chat store at 127.0.0.1:8124']);
		expect(blocked('exec_shell_command', { command: 'curl localhost:8124/api/conversations' })).toEqual(['the chat store at 127.0.0.1:8124']);
		expect(blocked('exec_shell_command', { command: 'curl http://127.0.0.1:8123/props' })).toEqual([]);
		expect(blocked('exec_shell_command', { command: 'ls && uv run pytest' })).toEqual([]);
	});

	it('does not look at other tools or bad input', () => {
		expect(blocked('get_info', {})).toEqual([]);
		expect(blocked('some_mcp_tool', { path: '~/.llama-ui-lab/chats.db' })).toEqual([]);
		expect(blockedPrivatePaths('read_file', 'not json', priv)).toEqual([]);
	});
});

describe('the store folder under both of its names', async () => {
	const { blockedPrivatePaths } = await import('#lib/utils/folder-scope.ts');
	const moved = {
		aliases: ['/Users/me/.llama-ui-lab'],
		allowed: ['/Users/me/.margin/me', '/Users/me/.margin/chats/conv-1'],
		dataDir: '/Users/me/.margin',
		folder: '/Users/me/code/proj' as string | null,
		home: '/Users/me',
		storeAddress: '127.0.0.1:8124'
	};
	const blocked = (tool: string, args: object) => blockedPrivatePaths(tool, JSON.stringify(args), moved);

	it('blocks the database through the old name too (the old name is a link to the new folder)', () => {
		expect(blocked('read_file', { path: '~/.llama-ui-lab/chats.db' })).toEqual(['/Users/me/.margin/chats.db']);
		expect(blocked('read_file', { path: '/Users/me/.margin/chats.db' })).toEqual(['/Users/me/.margin/chats.db']);
		expect(blocked('exec_shell_command', { command: 'cat $HOME/.llama-ui-lab/schedule/approver.json' })).not.toEqual([]);
		expect(blocked('grep_search', { path: '/Users/me/.llama-ui-lab', pattern: 'x' })).not.toEqual([]);
	});

	it('refuses the old folder names (notebooks/, episodes/, memory/) by their text, as the store guard does through the link', () => {
		expect(blocked('read_file', { path: '/Users/me/.margin/episodes/conv-1/episode-01.transcript.md' })).toHaveLength(1);
		expect(blocked('read_file', { path: '/Users/me/.margin/notebooks/conv-1/log.jsonl' })).toHaveLength(1);
		expect(blocked('read_file', { path: '/Users/me/.margin/memory/rules.md' })).toHaveLength(1);
		expect(blocked('read_file', { path: '/Users/me/.margin/me/rules.md' })).toEqual([]);
		expect(blocked('read_file', { path: '/Users/me/.margin/chats/conv-1/episodes/episode-01.transcript.md' })).toEqual([]);
	});

	it('still lets this chat use its own folder when it was recorded under the old name', () => {
		expect(blocked('write_file', { path: '/Users/me/.llama-ui-lab/chats/conv-1/a.txt' })).toEqual([]);
		expect(blocked('write_file', { path: '/Users/me/.llama-ui-lab/chats/conv-2/a.txt' })).toHaveLength(1);
	});
});

describe('a chat in a workspace: the allowed list is the store\'s, nothing is built here', async () => {
	const { blockedPrivatePaths } = await import('#lib/utils/folder-scope.ts');
	const data = '/Users/me/.margin';
	const own = `${data}/workspaces/alpha/chats/a1`;
	const stores = {
		aliases: ['/Users/me/.llama-ui-lab'],
		allowed: [`${data}/me`, own, ...['rules.md', 'progress.md', 'notes.md', 'notes', 'history', 'WORKSPACE.md'].map((n) => `${data}/workspaces/alpha/${n}`)],
		dataDir: data,
		folder: `${own}/work` as string | null,
		home: '/Users/me',
		storeAddress: '127.0.0.1:8124'
	};
	const blocked = (tool: string, args: object, scope = stores) => blockedPrivatePaths(tool, JSON.stringify(args), scope);

	it('lets through me/, its own folder and its own workspace notes', () => {
		expect(blocked('read_file', { path: `${data}/me/rules.md` })).toEqual([]);
		expect(blocked('write_file', { path: `${own}/work/x.txt` })).toEqual([]);
		expect(blocked('read_file', { path: `${data}/workspaces/alpha/notes/proj.md` })).toEqual([]);
		expect(blocked('read_file', { path: '../rules.md' })).toEqual([]);
	});

	it("blocks another chat in the same workspace, another workspace's notes and the store's own folders", () => {
		expect(blocked('read_file', { path: `${data}/workspaces/alpha/chats/a2/rules.md` })).toHaveLength(1);
		expect(blocked('read_file', { path: `${data}/workspaces/beta/notes.md` })).toHaveLength(1);
		expect(blocked('read_file', { path: `${data}/workspaces/alpha/folders.json` })).toHaveLength(1);
		expect(blocked('read_file', { path: `${data}/schedule/jobs.json` })).toHaveLength(1);
		expect(blocked('read_file', { path: '../../a2/rules.md' })).toHaveLength(1);
		expect(blocked('grep_search', { path: `${data}/workspaces`, pattern: 'x' })).toHaveLength(1);
	});

	it('allows nothing inside the store folder when the store has not told the page its list yet (fail closed)', () => {
		expect(blocked('read_file', { path: `${own}/rules.md` }, { ...stores, allowed: [] })).toHaveLength(1);
		expect(blocked('read_file', { path: '/Users/me/code/proj/a.ts' }, { ...stores, allowed: [] })).toEqual([]);
	});

	it('blocks the old name of the folder, spelled through its link', () => {
		expect(blocked('read_file', { path: '/Users/me/.llama-ui-lab/workspaces/beta/notes.md' })).toHaveLength(1);
		expect(blocked('read_file', { path: `/Users/me/.llama-ui-lab/workspaces/alpha/chats/a1/rules.md` })).toEqual([]);
	});
});

describe('JSON null arguments (the app has always thrown on them, before the tool runs)', () => {
	it('throws for the file and shell tools, which read the arguments, and not for a tool that does not', async () => {
		const { blockedPrivatePaths, outsidePaths } = await import('#lib/utils/folder-scope.ts');
		const scope = { aliases: [], allowed: [], dataDir: '/Users/p/.margin', folder: '/Users/p/project', home: '/Users/p', storeAddress: '127.0.0.1:8124' };
		const folder = { extraRoots: [], folder: '/Users/p/project', home: '/Users/p' };

		expect(() => blockedPrivatePaths('read_file', 'null', scope)).toThrow(TypeError);
		expect(() => blockedPrivatePaths('exec_shell_command', 'null', scope)).toThrow(TypeError);
		expect(() => outsidePaths('grep_search', 'null', folder)).toThrow(TypeError);
		expect(blockedPrivatePaths('notebook_read', 'null', scope)).toEqual([]);
		expect(outsidePaths('notebook_read', 'null', folder)).toEqual([]);
	});
});
