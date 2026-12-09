import { parseMarkedSnippet, SNIPPET_MARK_END, SNIPPET_MARK_START } from '#lib/utils/conversation-search.ts';
import { describe, expect, it } from 'vitest';

const mark = (word: string) => `${SNIPPET_MARK_START}${word}${SNIPPET_MARK_END}`;

describe('parseMarkedSnippet', () => {
	it('splits the text into plain parts and matched words, in order', () => {
		expect(parseMarkedSnippet(`plan a ${mark('trip')} to ${mark('Paris')} soon`)).toEqual([
			{ hit: false, text: 'plan a ' },
			{ hit: true, text: 'trip' },
			{ hit: false, text: ' to ' },
			{ hit: true, text: 'Paris' },
			{ hit: false, text: ' soon' }
		]);
	});

	it('puts the text on one line', () => {
		const text = parseMarkedSnippet(`first\n\nline ${mark('needle')}\n  next`).map((p) => p.text).join('');

		expect(text).toBe('first line needle next');
	});

	it('does not mistake brackets in the text for matches', () => {
		expect(parseMarkedSnippet(`see [1] for the ${mark('table')}`)).toEqual([
			{ hit: false, text: 'see [1] for the ' },
			{ hit: true, text: 'table' }
		]);
	});

	it('ends a mark that was never closed with the text, and shows nothing for nothing', () => {
		expect(parseMarkedSnippet(`a ${SNIPPET_MARK_START}b`)).toEqual([
			{ hit: false, text: 'a ' },
			{ hit: true, text: 'b' }
		]);
		expect(parseMarkedSnippet('')).toEqual([]);
	});
});
