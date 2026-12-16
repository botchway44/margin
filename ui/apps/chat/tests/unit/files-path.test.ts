// The Files browser's folder paths (utils/files-path.ts): the path bar's pieces, the folder above, and the check of a path before it is remembered or sent.
import { crumbs, EARLIER, folderName, isRoot, MAX_PATH, parentOf, pathOk, ROOT } from '#lib/utils/files-path.ts';
import { describe, expect, it } from 'vitest';

describe('the path bar', () => {
	it('starts with "This chat" and holds one piece per folder below work', () => {
		expect(crumbs(ROOT)).toEqual([{ label: 'This chat', path: 'work' }]);
		expect(crumbs('work/charts')).toEqual([
			{ label: 'This chat', path: 'work' },
			{ label: 'charts', path: 'work/charts' }
		]);
		expect(crumbs('work/charts/2026').map((c) => c.label)).toEqual(['This chat', 'charts', '2026']);
		expect(crumbs('work/charts/2026').map((c) => c.path)).toEqual(['work', 'work/charts', 'work/charts/2026']);
	});

	it('puts older files under "Earlier files", beside work, never under it', () => {
		expect(crumbs(EARLIER).map((c) => [c.label, c.path])).toEqual([
			['This chat', 'work'],
			['Earlier files', '']
		]);
		expect(crumbs('old/sub').map((c) => [c.label, c.path])).toEqual([
			['This chat', 'work'],
			['Earlier files', ''],
			['old', 'old'],
			['sub', 'old/sub']
		]);
	});

	it('names the folder on screen for the narrow bar', () => {
		expect(folderName(ROOT)).toBe('This chat');
		expect(folderName('work/charts')).toBe('charts');
		expect(folderName(EARLIER)).toBe('Earlier files');
	});
});

describe('the folder above', () => {
	it('stops at work, and Earlier files go up to it too', () => {
		expect(parentOf('work/charts/2026')).toBe('work/charts');
		expect(parentOf('work/charts')).toBe('work');
		expect(parentOf(ROOT)).toBe('work');
		expect(parentOf(EARLIER)).toBe('work');
		expect(parentOf('old')).toBe('');
		expect(parentOf('old/sub')).toBe('old');
		expect(isRoot(ROOT)).toBe(true);
		expect(isRoot('work/charts')).toBe(false);
	});
});

describe('a path worth keeping', () => {
	it('takes the top of the chat folder and plain folders', () => {
		for (const ok of ['', 'work', 'work/a b/c.d', 'wörk/ñ']) expect(pathOk(ok), ok).toBe(true);
	});

	it('refuses what the store would: dot pieces, a leading slash, empty pieces, control characters, backslashes, a very long path', () => {
		for (const bad of ['..', 'work/../x', './x', 'work/./x', '/etc', 'work//x', 'work/', 'a\u0000b', 'a\nb', 'a\\b', 'x'.repeat(MAX_PATH + 1)]) expect(pathOk(bad), JSON.stringify(bad)).toBe(false);

		expect(pathOk('x'.repeat(MAX_PATH))).toBe(true);
	});
});
