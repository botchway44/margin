import { MemoryBudget, memoryNoteId } from '#lib/utils/memory-budget.ts';
import { describe, expect, it } from 'vitest';

const DIR = '/Users/x/.margin/chats/9ad6d2a6-aaaa-bbbb-cccc-0123456789ab/episodes';
const read = (path: string): [string, string] => ['read_file', JSON.stringify({ path })];

describe('what the Context tab can read of the run\'s memory budget', () => {
	it('turns a note file into the id the node page uses', () => {
		expect(memoryNoteId(...read(`${DIR}/node-03.md`))).toBe('n3');
		expect(memoryNoteId(...read(`${DIR}/group-01.md`))).toBe('g1');
		expect(memoryNoteId(...read(`${DIR}/ledger-03.md`))).toBeNull();
		expect(memoryNoteId(...read('/Users/x/project/src/main.ts'))).toBeNull();
	});

	it('counts and names what was opened, and a refused or failed call is not counted', () => {
		const budget = new MemoryBudget();

		expect(budget.usage()).toEqual({ exact: 0, notes: 0, opened: [] });
		budget.charge(...read(`${DIR}/node-03.md`));
		budget.charge(...read(`${DIR}/episode-03.transcript.md`));
		expect(budget.usage()).toEqual({ exact: 1, notes: 1, opened: ['n3'] });
		budget.charge(...read(`${DIR}/group-01.md`));
		expect(budget.charge(...read(`${DIR}/node-04.md`))).not.toBeNull();
		expect(budget.usage().opened).toEqual(['n3', 'g1']);
		budget.refund(...read(`${DIR}/group-01.md`));
		expect(budget.usage()).toEqual({ exact: 1, notes: 1, opened: ['n3'] });
	});

	it('a usage snapshot is a copy: changing it never changes the budget', () => {
		const budget = new MemoryBudget();

		budget.charge(...read(`${DIR}/node-03.md`));
		budget.usage().opened.push('x');
		expect(budget.usage().opened).toEqual(['n3']);
	});
});
