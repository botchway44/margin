import { COMPACTION } from '#lib/constants/compaction.constants.ts';
import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { AUTO_COMPACT_CHOICES, AUTO_COMPACT_DEFAULT } from '#lib/utils/compaction-setting.ts';
import {
	assessDraft,
	coveredKey,
	type DraftContext,
	draftIsValid,
	memoryIsShort,
	notesKey,
	type PrepareInput,
	type PresummaryDraft,
	presummaryStartPercent,
	recipeKey,
	retryBlocked,
	shouldPrepare} from '#lib/utils/presummary.ts';
import { describe, expect, it } from 'vitest';

function msg(id: string, content = `text of ${id}`, extra?: unknown[]): DatabaseMessage {
	return {
		children: [],
		content,
		convId: 'conv',
		extra,
		id,
		parent: null,
		role: MessageRole.USER,
		timestamp: 0,
		type: MessageType.TEXT
	} as DatabaseMessage;
}

/** One token per character, so a gap in a test is a number a person can read. */
const oneEach = (m: DatabaseMessage): number => m.content.length;
const WINDOW = 32_000;
// 3% of 32000 = 960 tokens exactly; 10% = 3200.
const THREE_PERCENT = 960;
// A chat of 12 messages; the draft covers the first 6.
const path = Array.from({ length: 12 }, (_, i) => msg(`m${i}`, 'x'.repeat(100 + i)));
const RECIPE = recipeKey({ preserveSteps: 5, preserveTokens: 3000, prompt: 'Summarize', systemPrompt: 'Be brief.', writer: 'local-small' });

function draftOf(covered: DatabaseMessage[], over: Partial<PresummaryDraft> = {}): PresummaryDraft {
	const key = coveredKey(covered);

	return {
		append: false,
		baseNodeId: null,
		convId: 'conv',
		coveredHash: key.hash,
		coveredIds: key.ids,
		createdAt: 1,
		kept: 5,
		model: 'local-small',
		notesHash: null,
		recipe: RECIPE,
		summary: 'the summary',
		...over
	};
}

function ctxOf(over: Partial<DraftContext<DatabaseMessage>> = {}): DraftContext<DatabaseMessage> {
	return { baseNodeId: null, convId: 'conv', notesHash: null, path, recipe: RECIPE, ...over };
}

describe('presummaryStartPercent: ten points before the auto point', () => {
	it('is 60 at the default 70, 50 at 60, 70 at 80', () => {
		expect(presummaryStartPercent(0.7)).toBe(60);
		expect(presummaryStartPercent(0.6)).toBe(50);
		expect(presummaryStartPercent(0.8)).toBe(70);
	});

	it.each(AUTO_COMPACT_CHOICES.map((choice) => [choice, choice - 10] as const))('picker %i starts at %i', (choice, start) => {
		expect(presummaryStartPercent(choice / 100)).toBe(start);
	});

	it('pins the picker table: 60 to 50, 70 to 60, 80 to 70, Off (from the default 70) to 60', () => {
		const table = [...AUTO_COMPACT_CHOICES.map((c) => presummaryStartPercent(c / 100)), presummaryStartPercent(null)];

		expect([...AUTO_COMPACT_CHOICES]).toEqual([60, 70, 80]);
		expect(table).toEqual([50, 60, 70, 60]);
	});

	it('measures from the default point when auto-compact is Off', () => {
		expect(presummaryStartPercent(null)).toBe(AUTO_COMPACT_DEFAULT - 10);
		expect(presummaryStartPercent(null)).toBe(60);
	});

	it('ties the lead to the one constant, not a copy', () => {
		expect(COMPACTION.AUTO_THRESHOLD).toBe(0.7);
	});
});

const ready: PrepareInput = {
	autoAt: 0.7,
	draft: 'none',
	enabled: true,
	estimatedTokens: 19_201,
	hasCut: true,
	idle: true,
	memoryShort: false,
	retryBlocked: false,
	smallModelFree: true,
	windowTokens: WINDOW
};

describe('shouldPrepare', () => {
	it('starts above the point (60% of 32000 is 19200)', () => {
		expect(shouldPrepare(ready)).toEqual({ reason: 'start', start: true });
	});

	it('does not start exactly at the point (same strict comparison as the auto compaction)', () => {
		expect(shouldPrepare({ ...ready, estimatedTokens: 19_200 })).toEqual({ reason: 'below-point', start: false });
	});

	it('does not start one token under the point', () => {
		expect(shouldPrepare({ ...ready, estimatedTokens: 19_199 }).start).toBe(false);
	});

	it('moves the point with the setting: at 60% it starts above 50%', () => {
		expect(shouldPrepare({ ...ready, autoAt: 0.6, estimatedTokens: 16_001 }).start).toBe(true);
		expect(shouldPrepare({ ...ready, autoAt: 0.6, estimatedTokens: 16_000 }).start).toBe(false);
	});

	it('still starts with auto-compact Off, from the default point', () => {
		expect(shouldPrepare({ ...ready, autoAt: null, estimatedTokens: 19_201 }).start).toBe(true);
		expect(shouldPrepare({ ...ready, autoAt: null, estimatedTokens: 19_200 }).start).toBe(false);
	});

	it('names why not, for the log line', () => {
		expect(shouldPrepare({ ...ready, enabled: false }).reason).toBe('setting-off');
		expect(shouldPrepare({ ...ready, windowTokens: 0 }).reason).toBe('window-unknown');
		expect(shouldPrepare({ ...ready, windowTokens: undefined }).reason).toBe('window-unknown');
		expect(shouldPrepare({ ...ready, hasCut: false }).reason).toBe('nothing-to-cut');
		expect(shouldPrepare({ ...ready, idle: false }).reason).toBe('busy');
		expect(shouldPrepare({ ...ready, smallModelFree: false }).reason).toBe('small-model-busy');
		expect(shouldPrepare({ ...ready, memoryShort: true }).reason).toBe('memory-short');
		expect(shouldPrepare({ ...ready, retryBlocked: true }).reason).toBe('after-failure');
	});

	it('leaves a draft that is usable alone, and replaces one that is behind', () => {
		expect(shouldPrepare({ ...ready, draft: 'usable' })).toEqual({ reason: 'draft-current', start: false });
		expect(shouldPrepare({ ...ready, draft: 'behind' }).start).toBe(true);
		expect(shouldPrepare({ ...ready, draft: 'invalid' }).start).toBe(true);
	});
});

describe('retryBlocked: after a failure wait for 10% of the window of growth', () => {
	it('is free when nothing failed', () => {
		expect(retryBlocked(null, 999_999, WINDOW)).toBe(false);
	});

	it('blocks one token under the growth, frees at exactly 10%', () => {
		expect(retryBlocked(20_000, 20_000 + 3199, WINDOW)).toBe(true);
		expect(retryBlocked(20_000, 20_000 + 3200, WINDOW)).toBe(false);
	});

	it.each([NaN, 0, -1, Infinity])('blocks (fails safe) when the window is %s', (windowTokens) => {
		expect(retryBlocked(null, 1000, windowTokens)).toBe(true);
		expect(retryBlocked(500, 1000, windowTokens)).toBe(true);
	});

	it('blocks when a size is not a finite number', () => {
		expect(retryBlocked(NaN, 1000, WINDOW)).toBe(true);
		expect(retryBlocked(500, NaN, WINDOW)).toBe(true);
	});

	it('blocks when the chat shrank (a compaction) below the failed size', () => {
		expect(retryBlocked(20_000, 5000, WINDOW)).toBe(true);
	});
});

describe('memoryIsShort: the input of the skip-silently rule', () => {
	it('is short below the need, not at it', () => {
		expect(memoryIsShort(999, 1000)).toBe(true);
		expect(memoryIsShort(1000, 1000)).toBe(false);
	});

	it('does not skip when the free memory could not be read', () => {
		expect(memoryIsShort(null, 1000)).toBe(false);
	});
});

describe('coveredKey', () => {
	const six = path.slice(0, 6);

	it('keeps the ids in order and hashes the text', () => {
		const key = coveredKey(six);

		expect(key.ids).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5']);
		expect(key.hash).toMatch(/^[0-9a-f]{16}$/);
		expect(coveredKey(six).hash).toBe(key.hash);
	});

	it('changes when a message is edited (same ids)', () => {
		const edited = six.map((m, i) => (i === 2 ? msg('m2', 'something else') : m));

		expect(coveredKey(edited).ids).toEqual(coveredKey(six).ids);
		expect(coveredKey(edited).hash).not.toBe(coveredKey(six).hash);
	});

	it('changes when an attachment changes size, and when its text changes', () => {
		const a = [msg('a', 'hi', [{ content: 'y'.repeat(10), name: 'a.pdf', type: 'PDF' }])];
		const b = [msg('a', 'hi', [{ content: 'y'.repeat(11), name: 'a.pdf', type: 'PDF' }])];
		const img = [msg('a', 'hi', [{ base64Url: 'data:image/png;base64,AAAA', name: 'p.png', type: 'IMAGE' }])];

		expect(coveredKey(a).hash).not.toBe(coveredKey(b).hash);
		expect(coveredKey(a).hash).not.toBe(coveredKey(img).hash);
	});

	it('cannot be fooled by moving text between two messages', () => {
		expect(coveredKey([msg('a', 'ab'), msg('b', 'c')]).hash).not.toBe(coveredKey([msg('a', 'a'), msg('b', 'bc')]).hash);
	});

	it('changes when a tool call changes', () => {
		const withCall = (calls: string): DatabaseMessage => ({ ...msg('a', 'x'), toolCalls: calls });

		expect(coveredKey([withCall('[1]')]).hash).not.toBe(coveredKey([withCall('[2]')]).hash);
	});
});

describe('recipeKey and notesKey', () => {
	const base = { preserveSteps: 5, preserveTokens: 3000, prompt: 'Summarize', systemPrompt: 'Be brief.', writer: 'local-small' };

	it('is the same for the same inputs and differs for each one', () => {
		expect(recipeKey({ ...base })).toBe(RECIPE);
		expect(recipeKey({ ...base, prompt: 'Summarise' })).not.toBe(RECIPE);
		expect(recipeKey({ ...base, writer: 'chat' })).not.toBe(RECIPE);
		expect(recipeKey({ ...base, systemPrompt: 'Be verbose.' })).not.toBe(RECIPE);
		expect(recipeKey({ ...base, systemPrompt: '' })).not.toBe(RECIPE);
		expect(recipeKey({ ...base, preserveSteps: 4 })).not.toBe(RECIPE);
		expect(recipeKey({ ...base, preserveTokens: 2999 })).not.toBe(RECIPE);
	});

	it('hashes earlier notes, and none is none', () => {
		expect(notesKey(null)).toBeNull();
		expect(notesKey('a')).not.toBe(notesKey('b'));
		expect(notesKey('a')).toBe(notesKey('a'));
	});
});

describe('draftIsValid', () => {
	const six = path.slice(0, 6);

	it('accepts a draft whose messages are the start of the path', () => {
		expect(draftIsValid(draftOf(six), ctxOf())).toEqual({ valid: true });
	});

	it('keeps it when only the tail changed (a sibling, an edit or a delete after the covered part)', () => {
		const otherTail = [...six, msg('z1', 'other branch'), msg('z2', 'more')];

		expect(draftIsValid(draftOf(six), ctxOf({ path: otherTail })).valid).toBe(true);
		expect(draftIsValid(draftOf(six), ctxOf({ path: six })).valid).toBe(true);
	});

	it('drops it when a covered message was edited', () => {
		const edited = path.map((m, i) => (i === 3 ? msg('m3', 'edited text') : m));

		expect(draftIsValid(draftOf(six), ctxOf({ path: edited }))).toEqual({ reason: 'text-changed', valid: false });
	});

	it('drops it when a covered message was regenerated (new id)', () => {
		const regenerated = path.map((m, i) => (i === 3 ? msg('m3b', m.content) : m));

		expect(draftIsValid(draftOf(six), ctxOf({ path: regenerated }))).toEqual({ reason: 'not-a-prefix', valid: false });
	});

	it('drops it when one covered message was removed', () => {
		const removed = path.filter((m) => m.id !== 'm2');

		expect(draftIsValid(draftOf(six), ctxOf({ path: removed })).valid).toBe(false);
	});

	it('drops it when the path is shorter than what it covers', () => {
		expect(draftIsValid(draftOf(six), ctxOf({ path: path.slice(0, 5) }))).toEqual({ reason: 'not-a-prefix', valid: false });
	});

	it('drops it when the covered ids are reordered', () => {
		const swapped = [path[1], path[0], ...path.slice(2)];

		expect(draftIsValid(draftOf(six), ctxOf({ path: swapped })).valid).toBe(false);
	});

	it('drops a draft that covers nothing', () => {
		expect(draftIsValid(draftOf([]), ctxOf()).valid).toBe(false);
	});

	it('drops a draft made for a different chat, even when the ids match', () => {
		expect(draftIsValid(draftOf(six), ctxOf({ convId: 'other' }))).toEqual({ reason: 'other-chat', valid: false });
	});

	it('drops it after a new compaction (base node changed)', () => {
		expect(draftIsValid(draftOf(six), ctxOf({ baseNodeId: 'node-1' }))).toEqual({ reason: 'base-changed', valid: false });
		expect(draftIsValid(draftOf(six, { baseNodeId: 'node-1' }), ctxOf({ baseNodeId: 'node-1' })).valid).toBe(true);
	});

	it('drops it when the earlier notes changed (a merge or a restore)', () => {
		const d = draftOf(six, { append: true, notesHash: notesKey('old notes') });

		expect(draftIsValid(d, ctxOf({ notesHash: notesKey('old notes') })).valid).toBe(true);
		expect(draftIsValid(d, ctxOf({ notesHash: notesKey('merged notes') }))).toEqual({ reason: 'notes-changed', valid: false });
	});

	it('append false must hold a null notes hash: notes appearing later drop the draft', () => {
		expect(draftIsValid(draftOf(six), ctxOf()).valid).toBe(true);
		expect(draftIsValid(draftOf(six), ctxOf({ notesHash: notesKey('notes written later') }))).toEqual({ reason: 'notes-changed', valid: false });
	});

	it('append false with a notes hash is dropped, even when the hash matches now', () => {
		const d = draftOf(six, { append: false, notesHash: notesKey('notes') });

		expect(draftIsValid(d, ctxOf({ notesHash: notesKey('notes') }))).toEqual({ reason: 'notes-changed', valid: false });
	});

	it('append true with no notes hash is dropped', () => {
		expect(draftIsValid(draftOf(six, { append: true, notesHash: null }), ctxOf())).toEqual({ reason: 'notes-changed', valid: false });
	});

	it('append true with a matching notes hash is kept', () => {
		const d = draftOf(six, { append: true, notesHash: notesKey('notes') });

		expect(draftIsValid(d, ctxOf({ notesHash: notesKey('notes') })).valid).toBe(true);
	});

	it('drops it when the chat system prompt changed', () => {
		const changed = recipeKey({ preserveSteps: 5, preserveTokens: 3000, prompt: 'Summarize', systemPrompt: 'Be verbose.', writer: 'local-small' });

		expect(draftIsValid(draftOf(six), ctxOf({ recipe: changed }))).toEqual({ reason: 'recipe-changed', valid: false });
	});

	it('drops it when the prompt, the writer or the steps kept changed', () => {
		const changed = recipeKey({ preserveSteps: 5, preserveTokens: 3000, prompt: 'Another prompt', systemPrompt: 'Be brief.', writer: 'local-small' });

		expect(draftIsValid(draftOf(six), ctxOf({ recipe: changed }))).toEqual({ reason: 'recipe-changed', valid: false });
	});
});

describe('assessDraft: the gap is counted in tokens, at most 3% of the window', () => {
	const six = path.slice(0, 6);

	// Messages 6..cut are the gap. Build a path whose gap messages have exact sizes.
	function withGap(sizes: number[]): DatabaseMessage[] {
		return [...six, ...sizes.map((n, i) => msg(`g${i}`, 'y'.repeat(n)))];
	}

	function assess(gapPath: DatabaseMessage[], cut: number, windowTokens = WINDOW) {
		return assessDraft(draftOf(six), ctxOf({ path: gapPath }), cut, windowTokens, oneEach);
	}

	it.each([NaN, 0, Infinity])('never uses the draft when the window is %s', (windowTokens) => {
		expect(assess(path, 6, windowTokens)).toEqual({ gapTokens: 0, kind: 'behind' });
	});

	// The gap maths alone answers "usable" for these windows when the gap is not positive, so only the guard can say "behind".
	it.each([
		[-1, -1000],
		[-Infinity, -Infinity]
	])('never uses the draft when the window is %s, even when the gap maths alone would allow it', (windowTokens, gapEach) => {
		const gapPath = withGap([1]);

		expect(assessDraft(draftOf(six), ctxOf({ path: gapPath }), 7, windowTokens, () => gapEach)).toEqual({ gapTokens: gapEach * 1, kind: 'behind' });
	});

	it('is none without a draft', () => {
		expect(assessDraft(null, ctxOf(), 8, WINDOW, oneEach)).toEqual({ kind: 'none' });
	});

	it('is usable with no gap: the cut is the end of what the draft covers', () => {
		expect(assess(path, 6)).toEqual({ cut: 6, gapTokens: 0, kind: 'usable' });
	});

	it('is usable at a gap of exactly 3% of the window', () => {
		const gapPath = withGap([THREE_PERCENT]);

		expect(assess(gapPath, 7)).toEqual({ cut: 6, gapTokens: THREE_PERCENT, kind: 'usable' });
	});

	it('is behind at 3% plus one token', () => {
		const gapPath = withGap([THREE_PERCENT + 1]);

		expect(assess(gapPath, 7)).toEqual({ gapTokens: THREE_PERCENT + 1, kind: 'behind' });
	});

	it('counts tokens, not steps: many short steps within 3% are usable, one long step over it is not', () => {
		const manyShort = withGap(Array.from({ length: 40 }, () => 20));
		const oneLong = withGap([2000]);

		expect(assess(manyShort, 46).kind).toBe('usable');
		expect(assess(oneLong, 7).kind).toBe('behind');
	});

	it('scales with the window: the same gap is fine in a bigger window', () => {
		const gapPath = withGap([1500]);

		expect(assess(gapPath, 7, WINDOW).kind).toBe('behind');
		expect(assess(gapPath, 7, 65_536).kind).toBe('usable');
	});

	it('is invalid when the draft is not valid, with the reason', () => {
		const edited = path.map((m, i) => (i === 0 ? msg('m0', 'edited') : m));

		expect(assess(edited, 8)).toEqual({ kind: 'invalid', reason: 'text-changed' });
	});

	it('is invalid when the draft covers more than today cut would (it would keep fewer steps than asked)', () => {
		expect(assess(path, 5)).toEqual({ kind: 'invalid', reason: 'covers-past-cut' });
	});
});
