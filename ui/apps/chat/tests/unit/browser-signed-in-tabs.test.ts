import { afterEach, describe, expect, it, vi } from 'vitest';

const check = vi.hoisted(() => vi.fn());

vi.mock('#lib/stores/connector-permissions.svelte.ts', () => ({ connectorPermissions: { check } }));

import { appTabUrl, executeBrowserTool } from '#lib/services/browser.service.ts';

const APP_TABS = { ok: true, tabs: [{ tab: 1, title: 'Inbox', url: 'https://mail.test/inbox' }] };

describe('browser_tabs and the person pages', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		check.mockReset();
	});

	function rig(setting: 'allow' | 'ask' | 'blocked') {
		check.mockResolvedValue(setting);
		const appRun = vi.fn(async () => APP_TABS);

		vi.stubGlobal('window', { desktop: { browser: { run: appRun } } });
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, tabs: [{ tab: 1, title: 'Public', url: 'https://public.test/' }] }))));

		return appRun;
	}

	it('Always allow lists the app tabs too', async () => {
		const appRun = rig('allow');
		const result = await executeBrowserTool('browser_tabs', {}, 'c1');

		expect(appRun).toHaveBeenCalled();
		expect(result.content).toContain('app-1: "Inbox" https://mail.test/inbox');
		expect(result.content).toContain('bg-1');
	});

	it.each(['ask', 'blocked'] as const)('%s: the desktop is not even asked, nothing of the person pages reaches the model, and the model is told why', async (setting) => {
		const appRun = rig(setting);
		const result = await executeBrowserTool('browser_tabs', {}, 'c1');

		expect(appRun).not.toHaveBeenCalled();
		expect(result.content).not.toContain('mail.test');
		expect(result.content).toContain('bg-1');
		expect(result.content).toMatch(/signed-in browser/i);
	});

	it('looks up the address of one app tab for the card, and says nothing when it cannot', async () => {
		rig('ask');

		expect(await appTabUrl('app-1')).toBe('https://mail.test/inbox');
		expect(await appTabUrl('app-7')).toBe('');
		expect(await appTabUrl('bg-1')).toBe('');
		expect(await appTabUrl(undefined)).toBe('');
	});

	it('asks the desktop for the tabs of the chat that is asking, for the list and for the card (a chat owns its tabs)', async () => {
		const appRun = rig('allow');

		await executeBrowserTool('browser_tabs', {}, 'c1');
		expect(appRun).toHaveBeenLastCalledWith('tabs', expect.objectContaining({ action: 'tabs', chat: 'c1', report: true }));
		await appTabUrl('app-1', undefined, 'c2');
		expect(appRun).toHaveBeenLastCalledWith('tabs', expect.objectContaining({ chat: 'c2', report: true }));
	});
});
