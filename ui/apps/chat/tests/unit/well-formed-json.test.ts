import { describe, expect, it } from 'vitest';
import { stripLoneSurrogates, wellFormedJson } from '#lib/utils/well-formed-json.ts';

const HIGH = '\ud83d';
const LOW = '\ude00';

describe('wellFormedJson', () => {
	it('writes a string that ends in half an emoji as U+FFFD, not as a lone \\ud83d escape', () => {
		const out = wellFormedJson({ content: `abc${HIGH}` });

		expect(out).not.toContain('\\ud83d');
		expect(JSON.parse(out).content).toBe('abc�');
	});

	it('replaces a lone low half in the middle of the text', () => {
		expect(JSON.parse(wellFormedJson({ t: `a${LOW}b` })).t).toBe('a�b');
	});

	it('keeps a whole emoji exactly as it is', () => {
		const text = `hi ${HIGH}${LOW} there`;

		expect(JSON.parse(wellFormedJson({ t: text })).t).toBe(text);
	});

	it('reaches strings nested in lists and objects (messages with parts)', () => {
		const body = { messages: [{ content: [{ text: `x${HIGH}`, type: 'text' }], role: 'tool' }] };

		expect(JSON.parse(wellFormedJson(body)).messages[0].content[0].text).toBe('x�');
	});

	it('does not change text that only talks about escapes', () => {
		const text = 'the escape \\ud83d is written as text';

		expect(JSON.parse(wellFormedJson({ t: text })).t).toBe(text);
	});

	it('leaves numbers, booleans and null alone', () => {
		expect(JSON.parse(wellFormedJson({ a: 1, b: true, c: null }))).toEqual({ a: 1, b: true, c: null });
	});

	it('stripLoneSurrogates leaves text without halves identical', () => {
		expect(stripLoneSurrogates('plain text')).toBe('plain text');
	});
});
