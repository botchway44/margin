import { isOlderAppError, OLDER_APP_TEXT, readCapture } from '#lib/utils/annotate/browser-surface.ts';
import { describe, expect, it } from 'vitest';

/** A desktop app older than the page answers an unknown action with "unknown action X" (or, before the fix, "there is no tab undefined"): the person gets the one older-app sentence, never the raw error. */
describe('the running Margin app is older than the page', () => {
	for (const error of ['unknown action markupCapture', 'there is no tab undefined; open one with action open']) {
		it(`shows the older-app text for "${error}"`, () => {
			expect(isOlderAppError(error)).toBe(true);
			expect(readCapture({ error, ok: false })).toEqual({ kind: 'error', message: OLDER_APP_TEXT });
		});
	}

	it('never shows another desktop error text raw as an older-app line', () => {
		expect(isOlderAppError('No tab was given. Use browser_open first.')).toBe(false);
		expect(readCapture({ error: 'No tab was given. Use browser_open first.', ok: false })).toEqual({ kind: 'error', message: 'No tab was given. Use browser_open first.' });
	});
});
