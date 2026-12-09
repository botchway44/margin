import { ACTION_ICONS, actionIcon, actionSpins } from '../../src/lib/utils/action-icons.ts';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('the verb-to-icon mapping (the one place)', () => {
	it('gives the verbs the owner named their icon', () => {
		for (const verb of ['Start', 'Restart', 'Stop', 'Configure', 'Retry', 'Open', 'Remove'])
			expect(actionIcon(verb), verb).not.toBeNull();

		expect(actionIcon('Restart')).toBe(actionIcon('Retry'));
		expect(actionIcon('Start')).not.toBe(actionIcon('Stop'));
	});

	it('ignores case, spaces and dashes', () => {
		expect(actionIcon('  RESTART ')).toBe(actionIcon('restart'));
		expect(actionIcon('open-docker')).toBe(actionIcon('Open Docker'));
		expect(actionIcon('run_now')).toBe(actionIcon('Run now'));
	});

	it('returns no icon for an unknown, empty or inherited verb, and never throws', () => {
		for (const verb of ['Frobnicate', '', undefined, 'constructor', '__proto__', 'toString'])
			expect(actionIcon(verb), String(verb)).toBeNull();
	});

	it('spins only the turning-arrow verbs', () => {
		expect(actionSpins('Restart')).toBe(true);
		expect(actionSpins('Stop')).toBe(false);
		expect(actionSpins(undefined)).toBe(false);
	});

	it('keeps every key in its normal form', () => {
		for (const key of Object.keys(ACTION_ICONS)) expect(key).toBe(key.trim().toLowerCase());
	});
});

// A button for a verb that has an icon must be an ActionButton, so the same words never look different in two places. This reads the places that
// hold action buttons and fails on a plain <Button> whose only content is a mapped verb. Dialog footers (Close, Cancel, Connect) are not row actions.
const root = new URL('../../src/lib/components/app/', import.meta.url).pathname;

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		return statSync(path).isDirectory()
			? svelteFiles(path)
			: name.endsWith('.svelte')
				? [path]
				: [];
	});
}

/** file path (under components/app) -> why a text-only mapped verb is allowed there */
const ALLOW: Record<string, string> = {};

describe('no text-only action button for a verb that has an icon', () => {
	const plain = /<Button\b[^>]*>\s*([A-Za-z ]+?)\s*<\/Button>/g;

	it('finds none outside the allowlist', () => {
		const found: string[] = [];

		for (const path of svelteFiles(root)) {
			const rel = path.slice(root.length);
			const text = readFileSync(path, 'utf8');

			for (const match of text.matchAll(plain))
				if (actionIcon(match[1]) && !ALLOW[rel]) found.push(`${rel}: ${match[1]}`);
		}

		expect(found).toEqual([]);
	});

	it('proves the scan can see a positive', () => {
		expect([...'<Button size="sm">Restart</Button>'.matchAll(plain)].map((m) => m[1])).toEqual([
			'Restart'
		]);
	});
});
