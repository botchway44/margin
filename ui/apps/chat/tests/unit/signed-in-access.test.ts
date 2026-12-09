import { SIGNED_IN_SOURCE, decideSignedIn, signedInLine, signedInUse, visibleTabs } from '#lib/utils/signed-in-access.ts';
import { describe, expect, it } from 'vitest';

describe('which calls use the signed-in browser', () => {
	it('is only the app browser: a background tab or a background open never asks', () => {
		expect(signedInUse('browser_open', { url: 'example.com' })).toBeNull();
		expect(signedInUse('browser_open', { url: 'example.com', where: 'background' })).toBeNull();
		expect(signedInUse('browser_snapshot', { tab: 'bg-1' })).toBeNull();
		expect(signedInUse('read_file', { tab: 'app-1' })).toBeNull();
	});

	it('names the site for an open, and says read or act', () => {
		expect(signedInUse('browser_open', { url: 'https://mail.example.com/inbox', where: 'app' })).toEqual({ act: false, host: 'mail.example.com' });
		expect(signedInUse('browser_open', { url: 'mail.example.com', where: 'app' })?.host).toBe('mail.example.com');
	});

	it('a tab call uses the site the tab shows, and clicking or typing is acting', () => {
		expect(signedInUse('browser_snapshot', { tab: 'app-2' }, 'https://bank.test/a')).toEqual({ act: false, host: 'bank.test' });
		expect(signedInUse('browser_screenshot', { tab: 'app-2' }, 'https://bank.test/a')?.act).toBe(false);
		for (const tool of ['browser_click', 'browser_type', 'browser_select', 'browser_press', 'browser_eval', 'browser_close', 'browser_back', 'browser_scroll']) {
			expect(signedInUse(tool, { tab: 'app-2' }, 'https://bank.test/a')?.act, tool).toBe(true);
		}
	});

	it('an unknown site is still a use of the signed-in browser (never skipped for want of a name)', () => {
		expect(signedInUse('browser_click', { tab: 'app-9' })).toEqual({ act: true, host: '' });
		expect(signedInUse('browser_open', { url: 'not a url ::', where: 'app' })).toEqual({ act: false, host: '' });
	});
});

describe('the one short line', () => {
	it('says plainly what it can do and where, without a list', () => {
		expect(signedInLine({ act: false, host: 'bank.test' })).toBe('Read bank.test, where you are signed in, as you.');
		expect(signedInLine({ act: true, host: 'bank.test' })).toBe('Click and type on bank.test as you, where you are signed in.');
		expect(signedInLine({ act: true, host: '' })).toBe('Click and type as you on sites you are signed in to.');
		expect(signedInLine({ act: false, host: '' })).toBe('Read pages as you on sites you are signed in to.');
	});
});

describe('the setting decides', () => {
	it('uses the same three settings as every other connector', () => {
		expect(decideSignedIn('allow').action).toBe('run');
		expect(decideSignedIn('ask').action).toBe('ask');
		const refused = decideSignedIn('blocked');

		expect(refused.action).toBe('refuse');
		expect(refused.action === 'refuse' && /blocked/i.test(refused.message) && /do not try again/i.test(refused.message)).toBe(true);
	});

	it('has one source id, the one the store keeps', () => {
		expect(SIGNED_IN_SOURCE).toBe('signed_in_browser');
	});
});

describe('browser_tabs never lists the person pages unless the setting is Always allow', () => {
	const tabs = [
		{ tab: 1, title: 'A', url: 'https://a.test/' },
		{ tab: 2, title: 'Mail', url: 'https://mail.test/' }
	];

	it('allow shows them, ask and blocked show none and say so', () => {
		expect(visibleTabs(tabs, 'allow')).toEqual({ hidden: 0, tabs });
		expect(visibleTabs(tabs, 'ask')).toEqual({ hidden: 2, tabs: [] });
		expect(visibleTabs(tabs, 'blocked')).toEqual({ hidden: 2, tabs: [] });
		expect(visibleTabs([], 'ask')).toEqual({ hidden: 0, tabs: [] });
	});
});
