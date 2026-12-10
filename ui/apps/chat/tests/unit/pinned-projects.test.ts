// The projects pinned to the sidebar: read safely from the settings, flipped one id at a time.
import { parsePinned, togglePinned } from '#lib/utils/pinned-projects.ts';
import { describe, expect, it } from 'vitest';

describe('parsePinned', () => {
	it('reads a list of ids', () => {
		expect(parsePinned('["cs329z","llama-ui-lab"]')).toEqual(['cs329z', 'llama-ui-lab']);
	});

	it('gives nothing for a missing, broken or odd value', () => {
		expect(parsePinned(null)).toEqual([]);
		expect(parsePinned('')).toEqual([]);
		expect(parsePinned('{not json')).toEqual([]);
		expect(parsePinned('{"a":1}')).toEqual([]);
	});

	it('keeps only the text entries of a mixed list', () => {
		expect(parsePinned('["a",1,null,"b",{"x":1}]')).toEqual(['a', 'b']);
	});
});

describe('togglePinned', () => {
	it('adds an id that is not pinned, at the end', () => {
		expect(togglePinned(['a'], 'b')).toEqual(['a', 'b']);
	});

	it('removes an id that is pinned', () => {
		expect(togglePinned(['a', 'b'], 'a')).toEqual(['b']);
	});

	it('does not change the list it was given', () => {
		const list = ['a'];

		togglePinned(list, 'b');
		expect(list).toEqual(['a']);
	});
});
