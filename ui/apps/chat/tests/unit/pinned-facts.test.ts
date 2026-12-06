import {
	MAX_PINNED_FACTS,
	MAX_PINNED_FACT_CHARS,
	addFact,
	listFacts,
	pinnedFactsBlock,
	removeFact,
	setPendingFacts,
	setPinnedFacts,
	takePendingFacts
} from '#lib/utils/pinned-facts.ts';
import { describe, expect, it } from 'vitest';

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
		expect(listFacts(['a', 'b'])).toBe('1. a\n2. b');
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
