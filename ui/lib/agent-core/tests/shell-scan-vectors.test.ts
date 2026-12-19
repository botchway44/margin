// C-444 S3: the page's shell scan reads the same vector file as the store's (store/tests/sandbox/test_shell_scan_vectors.py), so the two cannot drift.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shellPaths } from '../src/folder-scope.js';

interface Case {
	command: string;
	id: string;
	tokens: string[];
}

const file = join(import.meta.dirname, '../../../../store/tests/vectors/shell-scan.json');
const cases: Case[] = JSON.parse(readFileSync(file, 'utf8')).cases;

describe('the shell scan vectors shared with the store', () => {
	it('has the attack spellings', () => {
		const ids = cases.map((c) => c.id);

		expect(cases.length).toBeGreaterThanOrEqual(15);
		expect(ids).toEqual(expect.arrayContaining(['double-slash-abs', 'quoted-home-then-path', 'cd-home-then-bare-name']));
	});

	for (const c of cases) {
		it(`${c.id}: ${c.command}`, () => {
			expect(shellPaths(c.command)).toEqual(c.tokens);
		});
	}
});
