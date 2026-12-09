import { budgetLine, memoryFileHref, memoryScopes, openedNodeRows, type MemoryFileCount } from '#lib/utils/context-memory.ts';
import { describe, expect, it } from 'vitest';

const file = (scope: MemoryFileCount['scope'], name: string, tokens: number, extra: Partial<MemoryFileCount> = {}): MemoryFileCount => ({ cut: false, exact: true, file: name, scope, tokens, ...extra });

describe('the Memory screen of the Context tab: scope rows', () => {
	const files = [file('me', 'rules.md', 640), file('me', 'progress.md', 210), file('chat', 'rules.md', 90), file('chat', 'progress.md', 30), file('job', 'progress.md', 12)];

	it('one row per scope, in the order the prompt has them, each with the sum of its files', () => {
		const rows = memoryScopes(files, { exact: true, tokens: 310 });

		expect(rows.map((r) => [r.key, r.tokens])).toEqual([
			['me', 850],
			['chat', 120],
			['job', 12],
			['tree', 310]
		]);
	});

	it('names and sizes only: a label and at most one short line, never text', () => {
		for (const row of memoryScopes(files, { exact: true, tokens: 310 })) {
			expect(row.label.length).toBeGreaterThan(0);
			expect(row.line.length).toBeLessThan(60);
			expect(Object.keys(row).sort()).toEqual(['exact', 'files', 'key', 'label', 'line', 'tokens']);
		}
	});

	it('a scope with no files and no manifest is left out (no empty rows)', () => {
		expect(memoryScopes([], null)).toEqual([]);
		expect(memoryScopes([file('me', 'rules.md', 5)], null).map((r) => r.key)).toEqual(['me']);
	});

	it('a scope is exact only when every file in it is', () => {
		const rows = memoryScopes([file('me', 'rules.md', 5), file('me', 'notes.md', 7, { exact: false })], null);

		expect(rows[0].exact).toBe(false);
	});

	it('parent and job files are one scope (a run chat\'s job notes)', () => {
		const rows = memoryScopes([file('parent', 'rules.md', 4), file('job', 'rules.md', 6)], null);

		expect(rows.map((r) => [r.key, r.tokens, r.files.length])).toEqual([['job', 10, 2]]);
	});

	it('a file cut to fit says so in its line', () => {
		const rows = memoryScopes([file('me', 'rules.md', 900, { cut: true })], null);

		expect(rows[0].files[0].line).toMatch(/cut to fit/i);
	});
});

describe('where a memory row goes', () => {
	it('your own notes open the About page, this chat\'s open its note page', () => {
		expect(memoryFileHref('me', 'rules.md', 'c1')).toBe('/memory/about/rules');
		expect(memoryFileHref('chat', 'progress.md', 'c1')).toBe('/memory/chat/c1/note/progress');
	});

	it('a file the Memory page has no page for does not navigate (null), never a dead link', () => {
		expect(memoryFileHref('job', 'rules.md', 'c1')).toBeNull();
		expect(memoryFileHref('me', 'mystery.md', 'c1')).toBeNull();
	});
});

describe('the read budget line and the nodes opened this run', () => {
	it('says how much of the budget this run spent, from the budget constants', () => {
		expect(budgetLine({ exact: 0, notes: 1, opened: ['n3'] })).toBe('Notes read 1 of 2 this run. Exact-words lookups 0 of 1.');
		expect(budgetLine({ exact: 1, notes: 2, opened: ['n3', 'g1'] })).toBe('Notes read 2 of 2 this run. Exact-words lookups 1 of 1.');
	});

	it('names the nodes the model opened and links each to its node page', () => {
		expect(openedNodeRows(['n3', 'g1'], 'c1')).toEqual([
			{ href: '/memory/chat/c1/node/n3', id: 'n3', label: 'Stored part 3' },
			{ href: '/memory/chat/c1/node/g1', id: 'g1', label: 'Group 1' }
		]);
	});
});
