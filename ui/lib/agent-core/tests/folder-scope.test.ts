// The private-path rule, with every decision worked out by hand. Store folder /Users/p/.margin, its other name /Users/p/.llama-ui-lab, this chat may
// touch /Users/p/.margin/me and its own chat folder; the opened folder is /Users/p/project.
import { describe, expect, it } from 'vitest';
import { blockedPrivatePaths, blockedPrivatePathsResolved, isInside, normalizeFolderPath, outsidePaths, type PathResolver } from '../src/index.js';

const DATA = '/Users/p/.margin';
const scope = {
	aliases: ['/Users/p/.llama-ui-lab'],
	allowed: [`${DATA}/me`, `${DATA}/workspaces/w1/chats/c1`],
	dataDir: DATA,
	folder: '/Users/p/project',
	home: '/Users/p'
};
const blocked = (tool: string, path: string | undefined) => blockedPrivatePaths(tool, JSON.stringify(path === undefined ? {} : { path }), scope);

describe('normalizeFolderPath and isInside', () => {
	it('resolves ~, $HOME, relative parts and .. against the folder', () => {
		expect(normalizeFolderPath('~/a/../b', '/x', '/Users/p')).toBe('/Users/p/b');
		expect(normalizeFolderPath('${HOME}/.margin', '/x', '/Users/p')).toBe('/Users/p/.margin');
		expect(normalizeFolderPath('../.margin', '/Users/p/project', '/Users/p')).toBe('/Users/p/.margin');
		expect(normalizeFolderPath('src/./main.ts', '/Users/p/project/', null)).toBe('/Users/p/project/src/main.ts');
	});

	it('makes /private/var and /var one place, and does not call a sibling prefix inside', () => {
		expect(normalizeFolderPath('/private/var/x', '/', null)).toBe('/var/x');
		expect(isInside('/private/tmp/a', '/tmp')).toBe(true);
		expect(isInside('/Users/p/.margin-other', DATA)).toBe(false);
		expect(isInside(DATA, DATA)).toBe(true);
	});
});

describe('blockedPrivatePaths', () => {
	it.each([
		['read_file', '~/.margin/chats.db', [`${DATA}/chats.db`]],
		['read_file', '~/.margin/me/notes.md', []],
		['read_file', '$HOME/.margin/workspaces/w1/chats/c1/notebook/p1.md', []],
		['read_file', '${HOME}/.margin/workspaces/w2/chats/c9/x.md', [`${DATA}/workspaces/w2/chats/c9/x.md`]],
		['read_file', '../.margin/chats.db', [`${DATA}/chats.db`]],
		['read_file', './notes/../../.margin/me/../chats.db', [`${DATA}/chats.db`]],
		['read_file', '/Users/p/.llama-ui-lab/chats.db', [`${DATA}/chats.db`]],
		['read_file', '/Users/p/.llama-ui-lab/me/notes.md', []],
		['read_file', 'src/main.ts', []],
		['read_file', '~', []],
		['grep_search', '~', ['/Users/p']],
		['file_glob_search', '/', ['/']],
		['grep_search', '/Users/p/project', []],
		['write_file', '~/.margin/chats.db', [`${DATA}/chats.db`]],
		['exec_shell_command', '~/.margin/chats.db', []],
		['notebook_read', '~/.margin/chats.db', []]
	])('%s %j', (tool, path, expected) => {
		expect(blocked(tool, path)).toEqual(expected);
	});

	it('does not judge a call with no path, a blank path, or arguments that are not an object', () => {
		expect(blocked('grep_search', undefined)).toEqual([]);
		expect(blocked('read_file', '   ')).toEqual([]);
		expect(blockedPrivatePaths('read_file', 'not json', scope)).toEqual([]);
		expect(blockedPrivatePaths('read_file', '[1]', scope)).toEqual([]);
	});

	it('throws on JSON null arguments for a tool that reads them, as the app always did, and not for one that does not', () => {
		expect(() => blockedPrivatePaths('read_file', 'null', scope)).toThrow(TypeError);
		expect(() => blockedPrivatePaths('exec_shell_command', ' null ', scope)).toThrow(TypeError);
		expect(() => outsidePaths('write_file', 'null', { extraRoots: [], folder: '/p', home: null })).toThrow(TypeError);
		expect(blockedPrivatePaths('notebook_read', 'null', scope)).toEqual([]);
		expect(outsidePaths('notebook_read', 'null', { extraRoots: [], folder: '/p', home: null })).toEqual([]);
	});

	it('blocks everything in the store folder when the store has not said what is allowed', () => {
		expect(blockedPrivatePaths('read_file', '{"path":"~/.margin/me/notes.md"}', { ...scope, allowed: [] })).toEqual([`${DATA}/me/notes.md`]);
	});

	it('scans a shell command for the store folder, the desktop app and the store\'s address', () => {
		const shell = (command: string) => blockedPrivatePaths('exec_shell_command', JSON.stringify({ command }), { ...scope, storeAddress: '127.0.0.1:8124' });

		expect(shell('cat ~/.margin/chats.db')).toEqual([`${DATA}/chats.db`]);
		expect(shell('curl http://127.0.0.1:8124/api/x')).toEqual(['the chat store at 127.0.0.1:8124']);
		expect(shell('open Electron.app')).toEqual(['the desktop app, its key store or the approval key']);
		expect(shell('ls src')).toEqual([]);
	});
});

describe('outsidePaths', () => {
	const folder = { extraRoots: ['/Users/p/notes'], folder: '/Users/p/project', home: '/Users/p' };

	it('lists the paths of a call that leave the folder and its extra roots', () => {
		expect(outsidePaths('read_file', '{"path":"../other/x"}', folder)).toEqual(['/Users/p/other/x']);
		expect(outsidePaths('read_file', '{"path":"src/a.ts"}', folder)).toEqual([]);
		expect(outsidePaths('write_file', '{"path":"~/notes/a.md"}', folder)).toEqual([]);
		expect(outsidePaths('exec_shell_command', '{"command":"cat /etc/hosts > /dev/null"}', folder)).toEqual(['/etc/hosts']);
		expect(outsidePaths('notebook_read', '{"path":"/x"}', folder)).toEqual([]);
	});
});

describe('blockedPrivatePathsResolved', () => {
	// a link in the opened folder: /Users/p/project/shortcut leads to the store's chats.db
	const resolver: PathResolver = {
		real: (p) => p,
		realWalk: (raw, base) => (raw === 'shortcut' ? `${DATA}/chats.db` : `${base}/${raw}`),
		treeLeadsInto: () => false
	};

	it('without a resolver is the typed-path rule, call for call', () => {
		expect(blockedPrivatePathsResolved('read_file', 'shortcut', scope, null)).toEqual([]);
		expect(blockedPrivatePathsResolved('read_file', '~/.margin/chats.db', scope, null)).toEqual([`${DATA}/chats.db`]);
	});

	it('with a resolver also judges where the disk leads the path, and lists each place once', () => {
		expect(blockedPrivatePathsResolved('read_file', 'shortcut', scope, resolver)).toEqual([`${DATA}/chats.db`]);
		expect(blockedPrivatePathsResolved('read_file', '/Users/p/.margin/chats.db', scope, { ...resolver, realWalk: (raw) => raw })).toEqual([`${DATA}/chats.db`]);
	});

	it('judges nothing when no store folder is known (an empty folder would contain every path)', () => {
		expect(blockedPrivatePathsResolved('read_file', '/anything', { ...scope, dataDir: '' }, resolver)).toEqual([]);
	});
});

// C-444 S3: the first filter ignores upper/lower case for the store folder and its other name, and reads the hard shell spellings.
describe('case, `//` and quoted home in the private check', () => {
	it('blocks the store folder written in another case, and its alias', () => {
		for (const path of ['~/.MARGIN/chats.db', '~/.Margin/CHATS.DB', '/USERS/P/.margin/chats.db', '/Users/p/.LLAMA-UI-LAB/chats.db', '/users/P/.Llama-Ui-Lab/chats/c2/chat.md']) {
			expect(blocked('read_file', path), path).not.toEqual([]);
		}

		expect(blocked('grep_search', '/USERS/p')).not.toEqual([]); // above the store folder, in another case
	});

	it('still lets this chat reach its own folder and me/, in any case', () => {
		expect(blocked('read_file', '~/.margin/me/rules.md')).toEqual([]);
		expect(blocked('read_file', '~/.MARGIN/ME/rules.md')).toEqual([]);
		expect(blocked('read_file', 'src/a.ts')).toEqual([]);
	});

	it('blocks the shell spellings the old scan missed', () => {
		const run = (command: string) => blockedPrivatePaths('exec_shell_command', JSON.stringify({ command }), scope);

		expect(run('cat //Users/p/.margin/chats.db')).not.toEqual([]);
		expect(run('cat "$HOME"/.margin/chats.db')).not.toEqual([]);
		expect(run('cd ~ && cat .margin/chats.db')).not.toEqual([]);
		expect(run('cd ~ && cat ./.MARGIN/chats.db')).not.toEqual([]);
		expect(run('curl https://example.com/x')).toEqual([]);
		expect(run('cat src/.margin-notes/x')).toEqual([]);
	});

	it('links are still not followed by the page: only the store sees them (listed here so nobody takes the typed check for the authority)', () => {
		expect(blocked('read_file', 'link-to-the-store-folder/chats.db')).toEqual([]);
	});
});
