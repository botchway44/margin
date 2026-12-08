import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The loading rules, as a test so the next screen cannot break them (AGENTS.md section 4): no "Loading..." text where a skeleton
 * belongs, no hand-rolled `{#each [0, 1, 2]}` skeleton blocks next to the shared pieces, and no screen that fetches on mount
 * and says "empty" before the first answer. Skeletons come from `SkeletonRows` / `SkeletonText` / `SkeletonCard` / `SkeletonBlock`,
 * and a screen's waiting state from `Loadable` or `createLoadGate`.
 */
const SRC = join(import.meta.dirname, '../../src');

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		if (statSync(path).isDirectory()) return svelteFiles(path);

		return path.endsWith('.svelte') ? [path] : [];
	});
}

/** places where the words describe a live action of the model (a tool running, a model starting), not data on its way to a list */
const ACTION_WORDS = ['ChatMessageToolCall', 'ContextGaugeLoadModel', 'ChatMessageAssistant', 'ChatMessageCompaction', 'ModelLoad', 'ModelConfigurationActions', 'DialogConfirmDownload'];
/** known, logged, and NOT to grow: SystemsPanel's "Checking..." shows only when the status call returned nothing (not while loading); PR C-94 edits those same lines, so they change there (then delete this entry) */
const KNOWN = ['systems/SystemsPanel.svelte'];

describe('loading screens use skeletons, never words', () => {
	const files = svelteFiles(SRC);

	it('finds the sources (so a green run means something)', () => {
		expect(files.length).toBeGreaterThan(200);
	});

	it('has no "Loading...", "Checking..." or "Searching..." text outside live-action messages', () => {
		const offenders: string[] = [];

		for (const file of files) {
			if (ACTION_WORDS.some((word) => file.includes(word)) || KNOWN.some((known) => file.endsWith(known))) continue;

			// comments and docs may name the words; only what a person can read counts
			const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*\/\/.*$/gm, '');

			if (/(>|['"`])\s*(Loading|Checking|Searching)\b[^<'"`\n]*\.\.\./.test(text)) offenders.push(file.replace(SRC, 'src'));
		}

		expect(offenders).toEqual([]);
	});

	it('has no hand-rolled skeleton lists: a screen uses SkeletonRows (one shape, one place)', () => {
		const offenders: string[] = [];

		for (const file of files) {
			const text = readFileSync(file, 'utf8');

			if (/\{#each \[0, 1(, 2)*(, 3)*\] as \w+ \(\w+\)\}<SkeletonBlock/.test(text)) offenders.push(file.replace(SRC, 'src'));
		}

		expect(offenders).toEqual([]);
	});
});
