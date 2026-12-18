// The live-folder block, over a fake disk: links are what the resolver says they are.
import { describe, expect, it } from 'vitest';
import { blockedLivePaths, type PathResolver } from '../src/index.js';

const LIVE = '/Users/p/.margin';
const scope = { folder: '/work/chat', home: '/Users/p', live: [LIVE] };
/** A disk where /work/chat/link leads into the live folder, and /work/chat/tree holds a link into it. */
const disk: PathResolver = {
	real: (p) => p,
	realWalk: (raw, base) => (raw === 'link' ? `${LIVE}/chats.db` : raw.startsWith('/') ? raw : `${base}/${raw}`),
	treeLeadsInto: (dir) => dir === '/work/chat/tree'
};

describe('blockedLivePaths', () => {
	it.each([
		['read_file', '~/.margin/chats.db', true],
		['write_file', '/Users/p/.margin/me/notes.md', true],
		['read_file', 'link', true],
		['read_file', 'notes.md', false],
		['grep_search', '~', true], // a search from the home folder walks into the live one
		['read_file', '~', false],
		['grep_search', 'tree', true], // a harmless folder that holds a link into it
		['grep_search', 'src', false],
		['notebook_read', '~/.margin/chats.db', false]
	])('%s %j blocked: %s', (tool, path, expected) => {
		expect(blockedLivePaths(tool, { path }, scope, disk).length > 0).toBe(expected);
	});

	it('judges a search with no path from the folder itself, and says where the disk leads it', () => {
		expect(blockedLivePaths('grep_search', {}, { ...scope, folder: LIVE }, disk)).toEqual([`${LIVE}/.`]);
		expect(blockedLivePaths('grep_search', {}, scope, disk)).toEqual([]);
	});
});
