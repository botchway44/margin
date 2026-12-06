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
