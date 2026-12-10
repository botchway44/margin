import { parseGuardAnswer } from '#lib/services/folder-guard.ts';
import { fileLine, filesLine, sizeText } from '#lib/utils/memory-page.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The Files screens (memory v2 slice 7d): their words, the guard's reason, and the rules a screen must keep (AGENTS.md section 4, rule 22). */
const ROOT = join(import.meta.dirname, '../..');
const source = (name: string) =>
	readFileSync(join(ROOT, 'src/lib/components/app/memory', name), 'utf8');

describe('the words of the Files screens', () => {
	it('sizes are short and honest', () => {
		expect(sizeText(0)).toBe('0 B');
		expect(sizeText(999)).toBe('999 B');
		expect(sizeText(12_400)).toBe('12 KB');
		expect(sizeText(2_500_000)).toBe('2.5 MB');
	});

	it('a file line counts the file itself as a version and says when it is gone', () => {
		const base = { modified: 0, present: true, saved: 2, size: 1500 };

		expect(fileLine(base)).toBe('3 versions · 2 KB');
		expect(fileLine({ ...base, saved: 0 })).toBe('Only one version · 2 KB');
		expect(fileLine({ ...base, present: false })).toBe('2 versions · Deleted from the folder');
		expect(filesLine([1])).toBe('1 file');
		expect(filesLine([1, 2])).toBe('2 files');
	});
});

describe("the guard's reason reaches the model instead of the private-folder text", () => {
	it('is read from the answer, and empty when there is none', () => {
		const answer = { blocked: ['/x'], verdict: 'blocked' };

		expect(parseGuardAnswer({ ...answer, reason: 'the disk is full' })?.reason).toBe(
			'the disk is full'
		);
		expect(parseGuardAnswer(answer)?.reason).toBe('');
	});
});

describe('the screens keep the design rules', () => {
	const names = ['MemoryFiles.svelte', 'MemoryFile.svelte', 'MemoryVersion.svelte'];

	it('have no accordion or in-row form; a row opens its own page', () => {
		for (const name of names)
			expect(source(name), name).not.toMatch(/accordion|collapsible|<details|aria-expanded/i);
		expect(source('MemoryFiles.svelte')).toMatch(/memoryLinks\.file\(/);
		expect(source('MemoryFile.svelte')).toMatch(/memoryLinks\.version\(/);
	});

	it('say the status with a shape and a word, never amber', () => {
		const file = source('MemoryFile.svelte');

		expect(file).toMatch(/icon: CheckCircleIcon, text: 'Latest'/);
		expect(file).toMatch(/text: version\.archived \? 'Archived' : 'Saved'/);

		for (const name of names) expect(source(name), name).not.toMatch(/amber|yellow|orange/i);
	});

	it('wait through the shared skeleton and offer Retry', () => {
		for (const name of names) {
			expect(source(name), name).toMatch(/SkeletonRows/);
			expect(source(name), name).toMatch(/LoadError/);
		}
	});
});
