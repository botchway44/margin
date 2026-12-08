import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COUNT_BADGE_MAX, formatCount } from '#lib/components/app/badges/count-badge.ts';

describe('formatCount', () => {
	it('shows the number as is up to the cap, and 99+ above it', () => {
		expect(formatCount(0)).toBe('0');
		expect(formatCount(5)).toBe('5');
		expect(formatCount(COUNT_BADGE_MAX)).toBe('99');
		expect(formatCount(COUNT_BADGE_MAX + 1)).toBe('99+');
		expect(formatCount(1234)).toBe('99+');
	});

	it('never shows a negative or fractional count', () => {
		expect(formatCount(-3)).toBe('0');
		expect(formatCount(4.9)).toBe('4');
	});
});

/**
 * A count beside a title, tab or nav item is a `CountBadge` (AGENTS.md section 4), never a bare number in muted text. This fails when a component
 * renders a lone count (`{count}`, `({total})`) as the whole content of a text-styled span. Prose like "Total matches: N" is not matched.
 */
const SRC = join(import.meta.dirname, '../../src');
const files = (dir: string): string[] =>
	readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		return statSync(path).isDirectory() ? files(path) : path.endsWith('.svelte') ? [path] : [];
	});
/** `<span class="... text-muted-foreground ...">{x.count}</span>` or `({x})`, where the expression names a count */
const BARE = /<span[^>]*class="[^"]*text-(?:caption|body-sm|body)[^"]*"[^>]*>\s*\(?\{[^}]*(?:(?<![a-zA-Z])(?:count|total|unread)|[a-z](?:Count|Total)|\.length)[^}]*\}\)?\s*<\/span>/;
/** known exceptions, each with a reason: keep this list short, never grow it to make a screen pass */
const ALLOWED: Record<string, string> = {
	'McpActiveServersAvatars.svelte': '"+N" overflow chip at the end of a row of avatars: it says "more of the same", not a total beside a label'
};

describe('bare counts', () => {
	const all = files(SRC);

	it('finds the sources', () => expect(all.length).toBeGreaterThan(200));

	it('no component renders a lone count as muted text beside a title', () => {
		const offenders = all.filter((file) => BARE.test(readFileSync(file, 'utf8')) && !Object.keys(ALLOWED).some((name) => file.endsWith(name)));

		expect(offenders.map((f) => f.slice(SRC.length))).toEqual([]);
	});

	it('the pattern can see a positive (so green means something)', () => {
		expect(BARE.test('<span class="text-caption text-muted-foreground">({folderCount})</span>')).toBe(true);
		expect(BARE.test('<span class="shrink-0 text-body-sm">{count}</span>')).toBe(true);
		expect(BARE.test('<span class="text-caption">Total: {count}</span>')).toBe(false);
	});
});
