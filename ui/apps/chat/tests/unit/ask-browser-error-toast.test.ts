import { beforeEach, describe, expect, it, vi } from 'vitest';

const info = vi.hoisted(() => vi.fn());

vi.mock('svelte-sonner', () => ({ toast: { info, error: info, success: info } }));
vi.mock('#lib/services/ask.service.ts', () => ({ addAskItem: vi.fn() }));

import { askSelectedWords } from '#lib/services/ask-browser.service.ts';

/** A tool error written for the model ("No tab was given...") is never shown to the person as a notice. */
describe('Ask > Selected words and the desktop app answering with an error', () => {
	beforeEach(() => info.mockClear());

	it('does not show the desktop error text in a toast', async () => {
		const outcome = await askSelectedWords({ run: async () => ({ ok: false, error: 'No tab was given. Use browser_open first, or pass the tab id from the last result.' }) });

		expect(outcome).toBe('failed');
		expect(info).toHaveBeenCalledTimes(1);
		expect(String(info.mock.calls[0]?.[0])).not.toMatch(/No tab was given|browser_open|tab id/);
	});
});
