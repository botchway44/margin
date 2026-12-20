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

describe('blockedLivePaths with an allowed root (the chat\'s own folder inside the live data folder)', () => {
	const OWN = `${LIVE}/chats/c1/work`;
	const own = { folder: OWN, home: '/Users/p', live: [LIVE], allowed: OWN };
	/** A disk where `OWN/out` leads outside the live folder, `OWN/in` leads to the live folder's database, and `OWN/tree` holds a link into it. */
	const ownDisk: PathResolver = {
		real: (p) => p,
		realWalk: (raw, base) => (raw === 'in' ? `${LIVE}/chats.db` : raw === 'out' ? '/elsewhere/x' : raw.startsWith('/') ? raw : `${base}/${raw}`),
		treeLeadsInto: (dir) => dir === `${OWN}/tree`
	};
	const blocked = (tool: string, path: string, scope = own) => blockedLivePaths(tool, { path }, scope, ownDisk).length > 0;

	it('opens the folder itself and what is under it, typed with a leading path or relative', () => {
		expect(blocked('read_file', `${OWN}/note.txt`)).toBe(false);
		expect(blocked('read_file', 'note.txt')).toBe(false);
		expect(blocked('write_file', `${OWN}/sub/new.md`)).toBe(false);
		expect(blocked('grep_search', OWN)).toBe(false);
	});

	it('keeps the rest of the live folder shut', () => {
		expect(blocked('read_file', `${LIVE}/chats.db`)).toBe(true);
		expect(blocked('read_file', `${LIVE}/chats/c2/work/x`)).toBe(true);
		expect(blocked('read_file', `${LIVE}/chats/c1/other`)).toBe(true);
		expect(blocked('read_file', `${OWN}/../../x`)).toBe(true);
		expect(blocked('grep_search', `${LIVE}/chats`)).toBe(true);
	});

	it('does not let a link inside the folder lead out to the live data, nor a search walk into a link to it', () => {
		expect(blocked('read_file', 'in')).toBe(true);
		expect(blocked('grep_search', `${OWN}/tree`)).toBe(true);
	});

	it('is judged on the typed path AND where the disk leads it: a typed path inside that leads outside the root is still a hit', () => {
		expect(blocked('read_file', `${OWN}/../../../chats.db`)).toBe(true);
	});

	it('ignores a root that is a live folder itself or holds one (a stored chat folder of "~/.margin" opens nothing)', () => {
		expect(blocked('read_file', `${LIVE}/chats.db`, { ...own, allowed: LIVE })).toBe(true);
		expect(blocked('read_file', `${LIVE}/chats.db`, { ...own, allowed: '/Users/p' })).toBe(true);
		expect(blocked('read_file', `${LIVE}/chats.db`, { ...own, allowed: '/' })).toBe(true);
	});

	it('with no allowed root the block is exactly as before', () => {
		expect(blocked('read_file', `${OWN}/note.txt`, { folder: OWN, home: '/Users/p', live: [LIVE] })).toBe(true);
	});
});
