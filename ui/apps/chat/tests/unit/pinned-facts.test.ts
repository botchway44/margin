import {
	MAX_PINNED_FACTS,
	MAX_PINNED_FACT_CHARS,
	MAX_PINNED_TOTAL_CHARS,
	addFact,
	listFacts,
	pinsUsage,
	pinnedFactsBlock,
	removeFact,
	setPendingFacts,
	setPinnedFacts,
	takePendingFacts
} from '#lib/utils/pinned-facts.ts';
import { describe, expect, it } from 'vitest';
import { MEMORY_LIMITS } from '#lib/constants/memory-limits.constants.ts';

describe('addFact', () => {
	it('adds a fact, tidies its spaces and keeps the order', () => {
		const first = addFact([], '  the secret   word is BANANA-7731 ');

		expect(first).toEqual({ facts: ['the secret word is BANANA-7731'], ok: true });
		expect(addFact(first.ok ? first.facts : [], 'second')).toEqual({ facts: ['the secret word is BANANA-7731', 'second'], ok: true });
	});

	it('refuses empty, too long, duplicate and too many, each with a reason', () => {
		expect(addFact([], '   ')).toMatchObject({ ok: false });
		expect(addFact([], 'x'.repeat(MAX_PINNED_FACT_CHARS + 1))).toMatchObject({ ok: false });
		expect(addFact(['a'], 'a')).toMatchObject({ ok: false, reason: 'That is already pinned.' });
		expect(addFact(Array.from({ length: MAX_PINNED_FACTS }, (_, i) => `f${i}`), 'one more')).toMatchObject({ ok: false });
		expect(addFact([], 'x'.repeat(MAX_PINNED_FACT_CHARS))).toMatchObject({ ok: true });
	});
});

describe('removeFact', () => {
	it('removes by the number /pins shows, or all', () => {
		expect(removeFact(['a', 'b', 'c'], '2')).toEqual({ facts: ['a', 'c'], ok: true });
		expect(removeFact(['a', 'b'], 'ALL')).toEqual({ facts: [], ok: true });
	});

	it('explains a bad number', () => {
		for (const bad of ['0', '4', 'x', '', '1.5', '-1']) expect(removeFact(['a', 'b', 'c'], bad)).toMatchObject({ ok: false });

		expect(removeFact([], '1')).toEqual({ ok: false, reason: 'Nothing is pinned.' });
	});
});

describe('what the model sees', () => {
	it('lists numbered facts for the user', () => {
		expect(listFacts(['a', 'b'])).toBe('1. a\n2. b\n(2 of 30, 2 of 6k characters)');
		expect(listFacts([])).toContain('Nothing is pinned');
	});

	it('puts every pinned fact of THAT chat into the block, and nothing for another chat', () => {
		setPinnedFacts('chat-a', ['the secret word is BANANA-7731', 'call me Kofi']);
		setPinnedFacts('chat-b', ['only for b']);

		const a = pinnedFactsBlock('chat-a');

		expect(a).toContain('- the secret word is BANANA-7731');
		expect(a).toContain('- call me Kofi');
		expect(a).not.toContain('only for b');
		expect(pinnedFactsBlock('chat-c')).toBe('');
		expect(pinnedFactsBlock(undefined)).toBe('');
		setPinnedFacts('chat-a', []);
		expect(pinnedFactsBlock('chat-a')).toBe('');
	});

	it('hands over facts pinned before the chat existed exactly once', () => {
		setPendingFacts(['early fact']);

		expect(takePendingFacts()).toEqual(['early fact']);
		expect(takePendingFacts()).toEqual([]);
	});
});

// Memory v2 slice 3b (docs/plans/memory-v2.md section 7.1): 30 facts, 500 characters each, 6,000 in all.
describe('the pin limits', () => {
	it('are the numbers of the plan', () => {
		expect(MEMORY_LIMITS).toEqual({ PINNED_MAX_FACTS: 30, PINNED_MAX_FACT_CHARS: 500, PINNED_MAX_TOTAL_CHARS: 6000 });
	});

	it('pin 30: the 30th is accepted and the 31st refused', () => {
		const twentyNine = Array.from({ length: 29 }, (_, i) => `fact ${i}`);
		const thirty = addFact(twentyNine, 'the thirtieth');

		expect(thirty.ok).toBe(true);
		expect(addFact(thirty.ok ? thirty.facts : [], 'the thirty-first')).toMatchObject({ ok: false });
	});

	it('500 characters: accepted at 500, refused at 501', () => {
		expect(addFact([], 'x'.repeat(500)).ok).toBe(true);
		expect(addFact([], 'x'.repeat(501)).ok).toBe(false);
	});

	it('6,000 characters in total: the last fact fits at 6,000 and is refused at 6,001', () => {
		const eleven = Array.from({ length: 11 }, (_, i) => String(i).padStart(2, '0') + 'x'.repeat(498)); // 5,500

		expect(addFact(eleven, 'y'.repeat(500)).ok).toBe(true); // 6,000
		expect(addFact([...eleven, 'z'.repeat(499)], 'w'.repeat(2))).toMatchObject({ ok: false, reason: expect.stringContaining('6000 characters in all') });
		expect(MAX_PINNED_TOTAL_CHARS).toBe(6000);
	});

	it('shows how full they are', () => {
		const facts = Array.from({ length: 21 }, (_, i) => `${i}`.padEnd(195, 'x'));

		expect(pinsUsage(facts)).toBe('21 of 30, 4.1k of 6k characters');
		expect(listFacts(['a'])).toContain('(1 of 30, 1 of 6k characters)');
	});
});
