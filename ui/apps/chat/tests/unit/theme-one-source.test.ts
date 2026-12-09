import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// The colour mode has ONE writer: the settings store (applyTheme, run by every save and at start). A screen that
// calls mode-watcher's setMode/toggleMode/resetMode itself previews a mode the saved setting does not hold, and the
// next start goes back to the saved one (2026-12-09: "the app always moves to another mode even when I choose
// system or dark"). desktop/test/theme.mjs is the end-to-end check.
const SRC = join(import.meta.dirname, '../../src');
const WRITER = join(SRC, 'lib/stores/settings/index.svelte.ts');
const CALLS = /\b(setMode|toggleMode|resetMode)\s*\(|\b(setMode|toggleMode|resetMode)\b[^\n]*from\s+'mode-watcher'|from\s+'mode-watcher'[^\n]*\b(setMode|toggleMode|resetMode)\b/;

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		if (statSync(path).isDirectory()) return files(path);

		return /\.(svelte|ts)$/.test(name) ? [path] : [];
	});
}

describe('colour mode has one writer', () => {
	it('only the settings store writes the mode', () => {
		const offenders = files(SRC)
			.filter((file) => file !== WRITER)
			.filter((file) => CALLS.test(readFileSync(file, 'utf8')))
			.map((file) => relative(SRC, file));

		expect(offenders).toEqual([]);
	});

	it('the store writes it in one place, from the saved setting', () => {
		const text = readFileSync(WRITER, 'utf8');

		expect(text.match(/\bsetMode\(/g)?.length).toBe(1);
		expect(text).toContain('this.applyTheme()');
	});
});
