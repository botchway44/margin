import { fileKind, fileParts, filesLine, shownFileName, sizeWords } from '#lib/utils/project-files.ts';
import { describe, expect, it } from 'vitest';

/** The Files tab's words (docs/plans/workspaces.md): one second line of the same shape for every file, and the counts in the page header. */
describe('the words of a project file', () => {
	const now = 1_700_000_000_000;

	it('gives an attached file and a made file the same icon and kind word, by extension', () => {
		const same = (name: string, type: string) => [fileKind({ name, type }), fileKind({ name, type: 'FILE' })];

		for (const [name, type, icon, word] of [
			['report.pdf', 'PDF', 'pdf', 'PDF'],
			['photo.png', 'IMAGE', 'image', 'Image'],
			['budget.xlsx', 'FILE', 'sheet', 'XLSX'],
			['data.csv', 'TEXT', 'csv', 'CSV'],
			['main.py', 'TEXT', 'code', 'PY'],
			['notes.md', 'TEXT', 'text', 'MD'],
			['readme.txt', 'TEXT', 'text', 'TXT'],
			['voice.mp3', 'AUDIO', 'audio', 'Audio']
		]) {
			const [a, b] = same(name, type);

			expect(a).toEqual({ icon, word });
			expect(b).toEqual({ icon, word });
		}
	});

	it('falls back to the attachment type when the name has no extension', () => {
		expect(fileKind({ name: 'scan', type: 'PDF' })).toEqual({ icon: 'pdf', word: 'PDF' });
		expect(fileKind({ name: 'clip', type: 'VIDEO' })).toEqual({ icon: 'video', word: 'Video' });
		expect(fileKind({ name: 'thing', type: 'FILE' })).toEqual({ icon: 'file', word: 'File' });
	});

	it('says sizes with one decimal at most', () => {
		expect(sizeWords(0)).toBe('Empty');
		expect(sizeWords(1)).toBe('1 byte');
		expect(sizeWords(900)).toBe('900 bytes');
		expect(sizeWords(1800)).toBe('1.8 KB');
		expect(sizeWords(340000)).toBe('332 KB');
		expect(sizeWords(2_400_000)).toBe('2.3 MB');
		expect(sizeWords(1_500_000_000)).toBe('1.4 GB');
		expect(sizeWords(2048)).toBe('2 KB');
	});

	it('builds the same second line for every file: kind, size, chat, when', () => {
		const attached = fileParts({ chatName: 'Essay', kind: 'attached', name: 'paper.pdf', size: 2048, type: 'PDF', when: now - 3 * 3_600_000 }, now);
		const made = fileParts({ chatName: '', kind: 'made', name: 'work/a.py', size: 0, type: 'FILE', when: now - 30_000 }, now);

		expect([attached.lead, attached.chat, attached.tail]).toEqual(['PDF · 2 KB · ', 'Essay', ' · 3 h ago']);
		expect(attached.origin).toBe('Attached');
		expect([made.lead, made.chat, made.tail]).toEqual(['PY · Empty · ', 'Untitled chat', ' · just now']);
		expect(made.origin).toBe('Made');
	});

	it('says where a download came from, and when it was left unopened (C-359)', () => {
		const csv = fileParts({ chatName: 'Budget', host: 'docs.example.com', kind: 'made', name: 'work/downloads/report.csv', notOpened: false, size: 12288, type: 'FILE', when: now - 3_600_000 }, now);
		const exe = fileParts({ chatName: 'Budget', host: 'files.example.com', kind: 'made', name: 'work/downloads/setup.exe', notOpened: true, size: 5, type: 'FILE', when: now - 3_600_000 }, now);

		expect([csv.lead, csv.chat, csv.tail]).toEqual(['CSV · 12 KB · from docs.example.com · ', 'Budget', ' · 60 min ago']);
		expect(csv.origin).toBe('Downloaded');
		expect(csv.hint).toBe('Downloaded from docs.example.com by the browser in this chat');
		expect(exe.lead).toBe('EXE · 5 bytes · not opened · from files.example.com · ');
		expect(exe.origin).toBe('Not opened');
		expect(exe.hint).toBe('Downloaded from files.example.com and left alone: Margin never opens or runs a download');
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
