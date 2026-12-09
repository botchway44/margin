import { COMPACTION } from '#lib/constants/index.ts';
import { MemoryBudget, memoryReadKind } from '#lib/utils/memory-budget.ts';
import { describe, expect, it } from 'vitest';

const DIR = '/Users/x/.margin/chats/9ad6d2a6-aaaa-bbbb-cccc-0123456789ab/episodes';
const read = (path: string): [string, string] => ['read_file', JSON.stringify({ path })];

describe('what counts as reading the stored notes', () => {
	it('knows a node, a group, the exact words and the folder', () => {
		expect(memoryReadKind(...read(`${DIR}/node-03.md`))).toBe('note');
		expect(memoryReadKind(...read(`${DIR}/group-01.md`))).toBe('note');
		expect(memoryReadKind(...read(`${DIR}/episode-03.transcript.md`))).toBe('exact');
		expect(memoryReadKind(...read(`${DIR}/ledger-03.md`))).toBe('exact');
		expect(memoryReadKind('grep_search', JSON.stringify({ pattern: 'E-4471', path: DIR }))).toBe('exact');
		expect(memoryReadKind('grep_search', JSON.stringify({ pattern: 'E-4471', path: `${DIR}/` }))).toBe('exact');
	});

	it('leaves every other read alone, and a tool that is not a file read', () => {
		expect(memoryReadKind(...read('/Users/x/project/notes/node-03.md'))).toBeNull();
		expect(memoryReadKind(...read(`${DIR}/outputs/abc.txt`))).toBeNull();
		expect(memoryReadKind(...read('/Users/x/project/src/main.ts'))).toBeNull();
		expect(memoryReadKind('exec_shell_command', JSON.stringify({ command: `cat ${DIR}/node-03.md` }))).toBeNull();
		expect(memoryReadKind('read_file', 'not json')).toBeNull();
		expect(memoryReadKind('read_file', '{}')).toBeNull();
	});
});

describe('paths are read as the file they lead to', () => {
	it('counts episodes/./node-01.md and double slashes and .. as the note they are', () => {
		expect(memoryReadKind(...read(`${DIR}/./node-03.md`))).toBe('note');
		expect(memoryReadKind(...read(`${DIR.replace('/episodes', '//episodes')}//node-03.md`))).toBe('note');
		expect(memoryReadKind(...read(`${DIR}/x/../node-03.md`))).toBe('note');
		expect(memoryReadKind(...read(`${DIR}/outputs/../episode-01.transcript.md`))).toBe('exact');
		expect(memoryReadKind(...read(`${DIR}\\node-03.md`))).toBe('note');
	});
});

describe('the budget of one question', () => {
	it('lets 2 notes and 1 exact-words lookup run and refuses the 3rd note and the 2nd lookup', () => {
		const budget = new MemoryBudget();

		expect(budget.charge(...read(`${DIR}/node-01.md`))).toBeNull();
		expect(budget.charge(...read(`${DIR}/group-01.md`))).toBeNull();
		expect(budget.charge(...read(`${DIR}/node-02.md`))).toBe(COMPACTION.MEMORY_BUDGET.REFUSED);
		expect(budget.charge(...read(`${DIR}/episode-01.transcript.md`))).toBeNull();
		expect(budget.charge('grep_search', JSON.stringify({ pattern: 'x', path: DIR }))).toBe(COMPACTION.MEMORY_BUDGET.REFUSED);
		expect(COMPACTION.MEMORY_BUDGET.REFUSED).toContain('answer from what you have');
	});

	it('gives the open back when the read failed (a missing file does not spend the budget)', () => {
		const budget = new MemoryBudget();

		for (let i = 0; i < 5; i++) {
			expect(budget.charge(...read(`${DIR}/node-09.md`))).toBeNull();
			budget.refund(...read(`${DIR}/node-09.md`));
		}

		expect(budget.charge(...read(`${DIR}/node-01.md`))).toBeNull();
		expect(budget.charge(...read(`${DIR}/node-02.md`))).toBeNull();
		expect(budget.charge(...read(`${DIR}/node-03.md`))).not.toBeNull();
	});

	it('does not count or refuse a read of anything else', () => {
		const budget = new MemoryBudget();

		for (let i = 0; i < 10; i++) expect(budget.charge(...read(`/Users/x/project/file${i}.ts`))).toBeNull();

		expect(budget.charge(...read(`${DIR}/node-01.md`))).toBeNull();
	});

	it('starts again with a new message: a new budget is a fresh one', () => {
		const first = new MemoryBudget();

		first.charge(...read(`${DIR}/node-01.md`));
		first.charge(...read(`${DIR}/node-02.md`));

		expect(first.charge(...read(`${DIR}/node-03.md`))).not.toBeNull();
		expect(new MemoryBudget().charge(...read(`${DIR}/node-03.md`))).toBeNull();
	});
});
