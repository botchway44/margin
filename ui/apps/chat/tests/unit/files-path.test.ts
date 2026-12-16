// The Files browser's folder paths (utils/files-path.ts): the path bar's pieces, the folder above, and the check of a path before it is remembered or sent.
import { crumbs, displayName, EARLIER, folderName, isRoot, MAX_PATH, parentOf, pathOk, ROOT } from '#lib/utils/files-path.ts';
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
	it('takes the top of the chat folder, work and plain folders (also below the old files)', () => {
		for (const ok of ['', 'work', 'work/a b/c.d', 'wörk/ñ', 'old/sub', 'a\\b']) expect(pathOk(ok), ok).toBe(true);
	});

	it('refuses what the store does: dot pieces and dotfiles, a leading slash, empty pieces, control characters, a long or deep path, a long piece', () => {
		for (const bad of ['..', 'work/../x', './x', 'work/./x', '/etc', 'work//x', 'work/', 'a\u0000b', 'a\nb', 'x'.repeat(MAX_PATH + 1), 'work/.ssh', 'work/.versions', Array.from({ length: 33 }, () => 'a').join('/'), 'work/' + 'é'.repeat(128)]) expect(pathOk(bad), JSON.stringify(bad)).toBe(false);

		expect(pathOk('x'.repeat(MAX_PATH))).toBe(false); // one piece of 1024 bytes
		expect(pathOk(Array.from({ length: 32 }, () => 'a').join('/'))).toBe(true);
		expect(pathOk('work/' + 'é'.repeat(127))).toBe(true); // 254 bytes
	});

	it("refuses the app's own names at the top in any case or Unicode form, and temp copies, but not below work", () => {
		for (const bad of ['rules.md', 'Rules.MD', 'CHAT.md', 'notebook', 'notebook/a', 'episodes', 'jobs/x', 'runs', 'history', 'pins.jsonl', 'pins.older.jsonl', 'pins.x', 'rules.md.tmp', 'notes.jsonl.abc.tmp', 'board.excalidraw', 'Work/a', 'notebo\u006fk'.normalize('NFD')]) expect(pathOk(bad), bad).toBe(false);

		expect(pathOk('no\u0301tebook')).toBe(true); // not the name `notebook` in any form: a different word
		expect(pathOk('work/rules.md')).toBe(true); // a file the model made, below work
		expect(pathOk('rules.md.keep/x')).toBe(false); // starts with the own name and a dot: a copy of it
		expect(pathOk('rulesx.md')).toBe(true);
	});
});

describe('names shown to a person', () => {
	it('writes out the characters that are invisible or turn the text around', () => {
		expect(displayName('plain.md')).toBe('plain.md');
		expect(displayName('a\u200bb')).toBe('a<U+200B>b');
		expect(displayName('x\u202Egpj.exe')).toBe('x<U+202E>gpj.exe');
		expect(displayName('a\u2066b\ufeff')).toBe('a<U+2066>b<U+FEFF>');
		expect(displayName('a\u200bb')).not.toBe(displayName('ab'));
	});
});
