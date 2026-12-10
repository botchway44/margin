import { ROUTES } from '#lib/constants/routes.constants.ts';
import type { Learned, LearnedRun } from '#lib/services/memory-learned.service.ts';
import { ACTION_ICONS } from '#lib/utils/action-icons.ts';
import { againstWords, learnedLine, newestRun, pendingCount, sourceWords, writerWords } from '#lib/utils/memory-learned.ts';
import { describe, expect, it } from 'vitest';

const run = (over: Partial<LearnedRun> = {}): LearnedRun => ({
	added: [{ id: 'a1', quote: 'I want to speak Spanish regularly', scope: 'me', text: 'Wants to speak Spanish regularly.' }],
	at: 1_800_000_000,
	external: false,
	kind: 'run',
	proposals: [],
	replaced: null,
	run: '1800000000000',
	scopes: [{ chats: 1, scope: 'me' }],
	undone: null,
	writer: 'local-small',
	writerLabel: "Margin's small model",
	wrote: true,
	...over
});
const data = (over: Partial<Learned> = {}): Learned => ({
	file: { chars: 0, exists: false },
	job: { approved: true, enabled: true, id: 'j-c0150d8e', lastAnswer: '', lastRun: null, lastStatus: null, nextRun: null, schedule: '0 3 * * *', state: 'ready' },
	pending: [],
	runs: [],
	...over
});

describe('the Learned from your chats words', () => {
	it('says what is waiting when nothing was learned yet', () => {
		expect(learnedLine(data({ job: { ...data().job!, approved: false, state: 'waiting' } }))).toContain('Waiting for your OK');
		expect(learnedLine(data({ job: { ...data().job!, state: 'paused' } }))).toContain('Paused');
		expect(learnedLine(data())).toContain('Nothing learned yet');
	});

	it('counts what was added and what is left to decide', () => {
		const proposal = { against: { file: 'notes.md' as const, line: 'x' }, id: 'p1', quote: 'q', scope: 'me', status: 'pending' as const, text: 't' };
		const line = learnedLine(data({ pending: [{ proposal, run: 'r' }], runs: [run({ proposals: [proposal] })] }));

		expect(line).toContain('1 line added');
		expect(line).toContain('1 to decide');
		expect(pendingCount(data({ pending: [{ proposal, run: 'r' }] }))).toBe(1);
	});

	it('says an undone run was undone, skips a run that did nothing, and steps back to the older run after an Undo', () => {
		expect(learnedLine(data({ runs: [run({ undone: 1_800_000_100 })] }))).toContain('Last run undone');
		expect(newestRun(data({ runs: [run({ added: [], proposals: [] }), run({ run: '1' })] }))?.run).toBe('1');
		expect(newestRun(data({ runs: [run({ run: '2', undone: 5 }), run({ run: '1' })] }))?.run).toBe('1');
		expect(newestRun(data({ runs: [run({ run: '2', undone: 5 }), run({ run: '1', undone: 4 })] }))?.run).toBe('2');
	});

	it('always says who wrote it, and says when the notes left the computer', () => {
		expect(writerWords(run())).toBe("Written by Margin's small model, on this computer.");
		expect(writerWords(run({ external: true, writerLabel: 'Claude' }))).toBe('Written by Claude. Your notes left this computer.');
	});

	it('names the file a proposal disagrees with, and where a line came from', () => {
		expect(againstWords('rules.md')).toBe('In your rules');
		expect(againstWords('progress.md')).toBe('In your progress');
		expect(againstWords('notes.md')).toContain('Margin knows');
		expect(sourceWords('me')).toContain('your chats');
		expect(sourceWords('alpha')).toContain('project');
	});

	it('has an Undo icon and the two routes', () => {
		expect(ACTION_ICONS.undo).toBeDefined();
		expect(ROUTES.MEMORY_LEARNED).toBe('/memory/learned');
		expect(ROUTES.MEMORY_PROPOSAL).toBe('/memory/learned/proposal/[run]/[pid]');
	});
});
