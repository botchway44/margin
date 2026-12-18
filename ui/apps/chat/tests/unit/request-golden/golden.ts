// Golden files for the request goldens: where they live, how one is written (only on an explicit record run), and how a difference is named.
// A golden is NEVER rewritten by a normal run: a normal run compares and fails with the first differing path and both values.
import type { Recorded } from './record';
import type { Scenario } from './scenario-types';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const GOLDEN_DIR = join(import.meta.dirname, 'golden');

/** Set only by `npm run goldens:record`. */
export const RECORDING = process.env.MARGIN_RECORD_GOLDENS === '1';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** The files the requests are built from: a person reading a golden diff knows where to look. */
const SOURCES = [
	'ui/apps/chat/src/lib/services/chat.service.ts (normalizeMessagesForApi, withLearningNotes, sendMessage)',
	'ui/apps/chat/src/lib/stores/agentic/index.svelte.ts (requestFor, runAgenticFlow)',
	'ui/apps/chat/src/lib/utils/prompt-parts.ts',
	'ui/apps/chat/src/lib/utils/pins-block.ts',
	'ui/apps/chat/src/lib/utils/compaction.ts',
	'ui/apps/chat/src/lib/utils/context-fit.ts'
];

export function goldenPath(name: string): string {
	return join(GOLDEN_DIR, `${name}.json`);
}

/** The text of a scenario's golden: stable key order, two-space indent, one trailing newline. */
export function renderGolden(scenario: Scenario, recorded: Recorded): string {
	const { normalized, requestFor, requests, summaries } = recorded;

	return `${JSON.stringify({ normalized, requestFor, requests, scenario: scenario.name, sources: SOURCES, summaries, title: scenario.title }, null, 2)}\n`;
}

/** Writes a golden. Refused anywhere but an explicit record run, and in CI. */
export function writeGolden(name: string, text: string): void {
	if (!RECORDING) throw new Error('goldens are written only by `npm run goldens:record`');

	if (process.env.CI) throw new Error('goldens are never recorded in CI');

	mkdirSync(GOLDEN_DIR, { recursive: true });
	writeFileSync(goldenPath(name), text);
}

function clip(value: Json | undefined): string {
	const text = JSON.stringify(value) ?? 'undefined';

	return text.length > 400 ? `${text.slice(0, 400)}... (${text.length} characters)` : text;
}

/** Two different strings: where they first differ, with the words around that place from each (a long text can agree for thousands of characters first). */
function stringDifference(expected: string, actual: string, path: string): string {
	let at = 0;

	while (at < expected.length && at < actual.length && expected[at] === actual[at]) at++;

	const around = (text: string): string =>
		JSON.stringify(text.slice(Math.max(0, at - 40), at + 60));

	return `${path} (a text; first different character at ${at} of ${expected.length} golden / ${actual.length} now)\n  golden: ...${around(expected)}\n  now:    ...${around(actual)}`;
}

/** The first place two JSON values differ, as a path like `requests[0].body.messages[0].content`, with both values. */
export function firstDifference(
	expected: Json | undefined,
	actual: Json | undefined,
	path = '$'
): string | null {
	if (JSON.stringify(expected) === JSON.stringify(actual)) return null;

	if (typeof expected === 'string' && typeof actual === 'string')
		return stringDifference(expected, actual, path);

	if (Array.isArray(expected) && Array.isArray(actual)) {
		for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
			const found = firstDifference(expected[i], actual[i], `${path}[${i}]`);

			if (found) return found;
		}
	}

	if (
		expected &&
		actual &&
		typeof expected === 'object' &&
		typeof actual === 'object' &&
		!Array.isArray(expected) &&
		!Array.isArray(actual)
	) {
		for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
			const found = firstDifference(expected[key], actual[key], `${path}.${key}`);

			if (found) return found;
		}
	}

	return `${path}\n  golden: ${clip(expected)}\n  now:    ${clip(actual)}`;
}

/** null when the golden matches; otherwise the sentence that says what to do and where it first differs. */
export function compareGolden(name: string, text: string): string | null {
	const file = goldenPath(name);

	if (!existsSync(file))
		return `golden ${name}.json is missing: run \`npm run goldens:record\`, read the diff, and commit it`;

	const kept = readFileSync(file, 'utf8');

	if (kept === text) return null;

	const expected: Json = JSON.parse(kept);
	const actual: Json = JSON.parse(text);

	return `golden ${name}.json is out of date. First difference: ${firstDifference(expected, actual) ?? '(same data, different formatting)'}\nIf the change is on purpose, run \`npm run goldens:record\`, read the diff, and commit it with the change.`;
}

/** Golden files that no scenario writes any more. */
export function strayGoldens(scenarios: Scenario[]): string[] {
	const wanted = new Set(scenarios.map((s) => `${s.name}.json`));

	return existsSync(GOLDEN_DIR) ? readdirSync(GOLDEN_DIR).filter((f) => !wanted.has(f)) : [];
}
