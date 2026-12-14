import { beforeEach, describe, expect, it, vi } from 'vitest';

const info = vi.hoisted(() => vi.fn());

vi.mock('svelte-sonner', () => ({ toast: { info, error: info, success: info } }));
vi.mock('#lib/services/ask.service.ts', () => ({ addAskItem: vi.fn() }));

import { askSelectedWords } from '#lib/services/ask-browser.service.ts';
import { OLDER_APP_TEXT, readCapture } from '#lib/utils/annotate/browser-surface.ts';

/** A desktop app older than the page answers an unknown action with "unknown action X" (or, before the fix, "there is no tab undefined"): the person gets the one older-app sentence, never the raw error. */
describe('the running Margin app is older than the page', () => {
	beforeEach(() => info.mockClear());

	for (const error of ['unknown action askSelection', 'there is no tab undefined; open one with action open']) {
		it(`shows the older-app text for "${error}"`, async () => {
			expect(await askSelectedWords({ run: async () => ({ ok: false, error }) })).toBe('failed');
			expect(info).toHaveBeenCalledTimes(1);
			expect(info.mock.calls[0]?.[0]).toBe(OLDER_APP_TEXT);
			expect(info.mock.calls[0]?.[1]).toMatchObject({ id: 'older-app' });
			expect(readCapture({ ok: false, error })).toEqual({ kind: 'error', message: OLDER_APP_TEXT });
		});
	}

	it('never shows another desktop error text raw', async () => {
		await askSelectedWords({ run: async () => ({ ok: false, error: 'No tab was given. Use browser_open first.' }) });
		expect(String(info.mock.calls[0]?.[0])).not.toMatch(/No tab was given/);
	});
});
