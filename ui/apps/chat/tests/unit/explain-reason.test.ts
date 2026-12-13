import { plainReason } from '#lib/explain/reason.ts';
import { describe, expect, it } from 'vitest';

describe('the plain sentence on a failed drawing', () => {
	it.each([
		['The page raised an error: Uncaught Error: boom', 'The page had an error and stopped.'],
		['The page raised an error: Blocked: the page tried to use connect-src', 'The page had an error and stopped.'],
		['The page drew nothing visible (it showed 0 visible things, at least 3 are needed).', 'The page did not draw anything.'],
		['The model sent an empty page.', 'The page did not draw anything.'],
		['The page never finished loading (probably an endless loop).', 'The page took too long.'],
		['The page has a loop that never ends (a while(true) loop).', 'The page took too long.'],
		['This drawing is too big to show (the limit is 40,000 characters).', 'The page is too big to show.'],
		['The drawing stopped responding.', 'The page stopped responding.'],
		['something else', 'The page could not be drawn.']
	])('%s', (error, sentence) => expect(plainReason(error)).toBe(sentence));
});
