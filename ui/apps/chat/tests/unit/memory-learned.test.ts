import { ROUTES } from '#lib/constants/routes.constants.ts';
import type { Learned, LearnedProposal, LearnedRun } from '#lib/services/memory-learned.service.ts';
import { ACTION_ICONS } from '#lib/utils/action-icons.ts';
import { againstWords, cameFromScheduled, keepWords, learnedLine, newestRun, pendingCount, quoteWords, sourceWords, whyWords, writerWords } from '#lib/utils/memory-learned.ts';
import { describe, expect, it } from 'vitest';

const run = (over: Partial<LearnedRun> = {}): LearnedRun => ({
	added: [{ chat: 'c-a', chatName: 'Spanish plan', id: 'a1', project: null, quote: 'I want to speak Spanish regularly', scope: 'me', text: 'Wants to speak Spanish regularly.' }],
	at: 1_800_000_000,
	external: false,
	kind: 'run',
	full: false,
	proposals: [],
	removed: [],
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
	file: { chars: 0, exists: false, max: 20_000 },
	keepRuns: 30,
	lines: [],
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
		const proposal: LearnedProposal = { against: { file: 'notes.md', line: 'x' }, chat: 'c-a', chatName: 'Spanish plan', id: 'p1', project: null, quote: 'q', scope: 'me', status: 'pending', text: 't', why: 'differs' };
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
		expect(sourceWords({ chatName: 'Spanish plan', project: null })).toBe('From the chat "Spanish plan"');
		expect(sourceWords({ chatName: 'Plan', project: 'Alpha' })).toContain('in the project Alpha');
		expect(sourceWords({ chatName: '', project: null })).toContain('deleted');
	});

	it('says why a line was not written, and how far back Undo goes', () => {
		for (const why of ['notes', 'project', 'differs', 'full'] as const) expect(whyWords({ why }).length).toBeGreaterThan(20);

		expect(whyWords({ why: 'notes' })).toContain('not your own words');
		expect(keepWords(30)).toContain('last 30 changes');
	});

	it('says whose words a quote is, and why a line that went beyond them was held back', () => {
		expect(quoteWords({ own: true, quote: 'I want Spanish' })).toBe('You said: "I want Spanish"');
		expect(quoteWords({ quote: 'I want Spanish' })).toBe('Its notes said: "I want Spanish"');
		expect(whyWords({ own: true, why: 'notes' })).toContain('more than your own words');
		expect(whyWords({ why: 'declined' })).toContain('declined or removed');
	});

	it('knows it was opened from Scheduled, in the search, in the hash or in the live address', () => {
		const url = (hash: string, from: string | null) => ({ hash, searchParams: { get: (key: string) => (key === 'from' ? from : null) } });

		expect(cameFromScheduled(url('', 'scheduled'))).toBe(true);
		expect(cameFromScheduled(url('#/memory/learned/p?from=scheduled', null))).toBe(true);
		expect(cameFromScheduled(url('', null), '#/x?a=1&from=scheduled')).toBe(true);
		expect(cameFromScheduled(url('', null), '#/x?from=scheduledish')).toBe(false);
		expect(cameFromScheduled(url('#/memory', 'other'))).toBe(false);
	});

	it('shows a removal as something that was done, so Undo has a run to belong to', () => {
		const removal = run({ added: [], kind: 'remove', removed: [{ id: 'r1', text: 'Likes tea.' }] });

		expect(newestRun(data({ runs: [removal] }))?.kind).toBe('remove');
	});

	it('has an Undo icon and the routes', () => {
		expect(ROUTES.MEMORY_LEARNED_LINES).toBe('/memory/learned/lines');
		expect(ROUTES.MEMORY_LEARNED_LINE).toBe('/memory/learned/line/[id]');
		expect(ACTION_ICONS.undo).toBeDefined();
		expect(ROUTES.MEMORY_LEARNED).toBe('/memory/learned');
		expect(ROUTES.MEMORY_PROPOSAL).toBe('/memory/learned/proposal/[run]/[pid]');
	});
});
