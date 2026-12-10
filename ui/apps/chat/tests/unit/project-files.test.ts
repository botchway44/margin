import { describe, expect, it } from 'vitest';
import { fileKindWords, fileLine, filesLine, shownFileName } from '#lib/utils/project-files.ts';

/** The Files tab's words (docs/plans/workspaces.md): one short line per file, and the counts in the page header. */
describe('the words of a project file', () => {
	const now = 1_700_000_000_000;

	it('says what kind of file it is as a person would', () => {
		expect(fileKindWords('IMAGE', 'attached')).toBe('Image');
		expect(fileKindWords('PDF', 'attached')).toBe('PDF');
		expect(fileKindWords('TEXT', 'attached')).toBe('Text');
		expect(fileKindWords('context', 'attached')).toBe('Text');
		expect(fileKindWords('AUDIO', 'attached')).toBe('Audio');
		expect(fileKindWords('VIDEO', 'attached')).toBe('Video');
		expect(fileKindWords('FILE', 'made')).toBe('Made by Margin');
		expect(fileKindWords('WHATEVER', 'attached')).toBe('File');
	});

	it('puts size, chat and time on one line, and leaves out a size it does not know', () => {
		expect(fileLine({ chatName: 'Essay', kind: 'attached', size: 2048, type: 'PDF', when: now - 3 * 3_600_000 }, now)).toBe('PDF · 2 KB · in Essay · 3 h ago');
		expect(fileLine({ chatName: '', kind: 'made', size: 0, type: 'FILE', when: now - 30_000 }, now)).toBe('Made by Margin · in Untitled chat · just now');
	});

	it('shows only the file name, not the work folder it sits in', () => {
		expect(shownFileName('work/notes/a.txt')).toBe('a.txt');
		expect(shownFileName('cat.png')).toBe('cat.png');
	});

	it('counts files in the page header and leaves a zero out', () => {
		expect(filesLine(4, 2, 1)).toBe('4 chats · 2 folders · 1 file');
		expect(filesLine(2, 0, 7)).toBe('2 chats · 7 files');
		expect(filesLine(0, 0, 0)).toBe('No chats yet');
		expect(filesLine(1, 1, null)).toBe('1 chat · 1 folder');
	});
});
