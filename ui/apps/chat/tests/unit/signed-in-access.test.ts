import { SIGNED_IN_SOURCE, alwaysChange, alwaysLabel, argsOfCall, decideSignedIn, groupOfKind, signedInLine, signedInUse, visibleTabs } from '#lib/utils/signed-in-access.ts';
import { describe, expect, it } from 'vitest';

describe('which calls use the signed-in browser', () => {
	it('is only the app browser: a background tab or a background open never asks', () => {
		expect(signedInUse('browser_open', { url: 'example.com' })).toBeNull();
		expect(signedInUse('browser_open', { url: 'example.com', where: 'background' })).toBeNull();
		expect(signedInUse('browser_snapshot', { tab: 'bg-1' })).toBeNull();
		expect(signedInUse('read_file', { tab: 'app-1' })).toBeNull();
	});

	it('opening a page as you is its own kind: a signed-in GET is not a plain read', () => {
		expect(signedInUse('browser_open', { url: 'https://mail.example.com/inbox', where: 'app' })).toEqual({ host: 'mail.example.com', kind: 'open' });
		expect(signedInUse('browser_open', { url: 'mail.example.com', where: 'app' })?.host).toBe('mail.example.com');
	});

	it('a tab call uses the site the tab shows: snapshot and screenshot read, eval runs code, the rest act', () => {
		expect(signedInUse('browser_snapshot', { tab: 'app-2' }, 'https://bank.test/a')).toEqual({ host: 'bank.test', kind: 'read' });
		expect(signedInUse('browser_screenshot', { tab: 'app-2' }, 'https://bank.test/a')?.kind).toBe('read');
		expect(signedInUse('browser_eval', { tab: 'app-2' }, 'https://bank.test/a')?.kind).toBe('code');

		for (const tool of ['browser_click', 'browser_type', 'browser_select', 'browser_press', 'browser_scroll', 'browser_back', 'browser_close']) {
			expect(signedInUse(tool, { tab: 'app-2' }, 'https://bank.test/a')?.kind, tool).toBe('act');
		}
	});

	it('an unknown site is still a use of the signed-in browser (never skipped for want of a name)', () => {
		expect(signedInUse('browser_click', { tab: 'app-9' })).toEqual({ host: '', kind: 'act' });
		expect(signedInUse('browser_open', { url: 'not a url ::', where: 'app' })).toEqual({ host: '', kind: 'open' });
	});

	it('missing or JSON null arguments never throw and never count as a signed-in call', () => {
		expect(signedInUse('browser_open', null)).toBeNull();
		expect(signedInUse('browser_snapshot', undefined)).toBeNull();
	});
});

describe('arguments that cannot be read are refused by the caller, never run', () => {
	it('is null for JSON null, a list, a number, broken text', () => {
		for (const raw of ['null', '[]', '5', '"x"', '{broken']) expect(argsOfCall(raw), raw).toBeNull();
		expect(argsOfCall('')).toEqual({});
		expect(argsOfCall('{"tab":"app-1"}')).toEqual({ tab: 'app-1' });
		expect(argsOfCall({ tab: 'app-1' })).toEqual({ tab: 'app-1' });
	});
});

describe('the one short line says what it can do', () => {
	it('reads, opens, acts and runs code each have their own line, naming the site', () => {
		expect(signedInLine({ host: 'bank.test', kind: 'read' })).toBe('Read bank.test, where you are signed in, as you.');
		expect(signedInLine({ host: 'bank.test', kind: 'open' })).toBe('Open bank.test as you, where you are signed in.');
		expect(signedInLine({ host: 'bank.test', kind: 'act' })).toBe('Click and type on bank.test as you, where you are signed in.');
		expect(signedInLine({ host: 'bank.test', kind: 'code' })).toBe('Run code on bank.test as you; it can read and send anything you can.');
		expect(signedInLine({ host: '', kind: 'act' })).toBe('Click and type as you on sites you are signed in to.');
		expect(signedInLine({ host: '', kind: 'read' })).toBe('Read pages as you on sites you are signed in to.');
		expect(signedInLine({ host: '', kind: 'code' })).toMatch(/Run code/);
	});
});

describe('Always allow covers only what it says', () => {
	it('a read card saves only the reading level, and says exactly that and every site', () => {
		expect(alwaysLabel('read')).toBe('Always allow reading on all sites');
		expect(alwaysChange('read')).toEqual({ reads: 'allow' });
	});

	it('opening and acting save acting (which includes reading) and say so', () => {
		for (const kind of ['open', 'act'] as const) {
			expect(alwaysLabel(kind)).toBe('Always allow acting as you on all sites');
			expect(alwaysChange(kind)).toEqual({ changes: 'allow', reads: 'allow' });
		}
	});

	it('running code has no Always allow at all', () => {
		expect(alwaysLabel('code')).toBeNull();
		expect(alwaysChange('code')).toBeNull();
	});

	it('reading is the store\'s reads group; everything else is changes', () => {
		expect(groupOfKind('read')).toBe('reads');

		for (const kind of ['open', 'act', 'code'] as const) expect(groupOfKind(kind)).toBe('changes');
	});
});

describe('the setting decides', () => {
	it('uses the same three settings as every other connector', () => {
		expect(decideSignedIn('allow', 'act').action).toBe('run');
		expect(decideSignedIn('ask', 'act').action).toBe('ask');
		const refused = decideSignedIn('blocked', 'read');

		expect(refused.action).toBe('refuse');
		expect(refused.action === 'refuse' && /blocked/i.test(refused.message) && /do not try again/i.test(refused.message)).toBe(true);
	});

	it('running code asks every time, even when acting is Always allow; Blocked still refuses it', () => {
		expect(decideSignedIn('allow', 'code').action).toBe('ask');
		expect(decideSignedIn('ask', 'code').action).toBe('ask');
		expect(decideSignedIn('blocked', 'code').action).toBe('refuse');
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
