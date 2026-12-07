import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeBrowserTool } from '#lib/services/browser.service.ts';

/** "Send immediately" and Stop abort the turn: a page action in the app's own browser must not hold them up. */
describe('app browser tool calls and an aborted turn', () => {
	afterEach(() => vi.unstubAllGlobals());

	function slowBridge() {
		const run = vi.fn(() => new Promise(() => {})); // a page that never finishes loading
		vi.stubGlobal('window', { desktop: { browser: { run } } });

		return run;
	}

	it('stops waiting for a slow page the moment the turn is aborted', async () => {
		slowBridge();
		const controller = new AbortController();
		const call = executeBrowserTool('browser_open', { url: 'https://mail.google.com', where: 'app' }, 'c1', controller.signal);

		setTimeout(() => controller.abort(), 20);

		await expect(call).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('does not even start when the turn was already aborted', async () => {
		slowBridge();
		const controller = new AbortController();

		controller.abort();

		await expect(executeBrowserTool('browser_open', { url: 'https://example.com', where: 'app' }, 'c1', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('still returns the reply of a normal call', async () => {
		vi.stubGlobal('window', { desktop: { browser: { run: vi.fn(async () => ({ ok: true, tab: 1, title: 'T', url: 'https://example.com' })) } } });
		const result = await executeBrowserTool('browser_open', { url: 'https://example.com', where: 'app' }, 'c1', new AbortController().signal);

		expect(result.isError).toBe(false);
	});
});
