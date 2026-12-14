import { effectiveSetting, parseStored, type StoredPermissions } from '#lib/utils/connector-permissions.ts';
import { alwaysChange, alwaysLabel, approvedNote, argsOfCall, chatGrantKey, chatGrantLabel, CODE_CONFIRM_BODY, CODE_TOOL, decideSignedIn, groupOfKind, SIGNED_IN_SOURCE, signedInLine, signedInWhy, type SignedInUse,signedInUse, visibleTabs } from '#lib/utils/signed-in-access.ts';
import { describe, expect, it } from 'vitest';

const use = (kind: SignedInUse['kind'], host = 'bank.test'): SignedInUse => ({ host, kind });
const grants = (...hosts: string[]) => new Set(hosts.map(chatGrantKey));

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
		expect(alwaysChange('read')).toEqual({ groups: { reads: 'allow' } });
	});

	it('opening and acting save acting (which includes reading) and say so', () => {
		for (const kind of ['open', 'act'] as const) {
			expect(alwaysLabel(kind)).toBe('Always allow acting as you on all sites');
			expect(alwaysChange(kind)).toEqual({ groups: { changes: 'allow', reads: 'allow' } });
		}
	});

	it('running code has its own Always allow: it says running code on all sites and saves ONLY the code level', () => {
		expect(alwaysLabel('code')).toBe('Always allow running code on all sites');
		expect(alwaysChange('code')).toEqual({ tools: { [CODE_TOOL]: 'allow' } });
		expect(CODE_TOOL).toBe('browser_eval');
	});

	it('reading is the store\'s reads group; everything else is changes', () => {
		expect(groupOfKind('read')).toBe('reads');

		for (const kind of ['open', 'act', 'code'] as const) expect(groupOfKind(kind)).toBe('changes');
	});
});

describe('the setting decides', () => {
	it('uses the same three settings as every other connector', () => {
		expect(decideSignedIn('allow', use('act')).action).toBe('run');
		expect(decideSignedIn('ask', use('act')).action).toBe('ask');
		const refused = decideSignedIn('blocked', use('read'));

		expect(refused.action).toBe('refuse');
		expect(refused.action === 'refuse' && /blocked/i.test(refused.message) && /do not try again/i.test(refused.message)).toBe(true);
	});

	it('running code follows its own level: ask asks, allow runs, Blocked refuses', () => {
		expect(decideSignedIn('ask', use('code')).action).toBe('ask');
		expect(decideSignedIn('allow', use('code')).action).toBe('run');
		expect(decideSignedIn('blocked', use('code')).action).toBe('refuse');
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

describe('the code level in the settings the page holds (mirrors the store)', () => {
	const stored = (entry: Partial<StoredPermissions['connectors'][string]>, damaged = false): StoredPermissions => ({ connectors: { [SIGNED_IN_SOURCE]: { defaults: 'strict', groups: {}, known: {}, tools: {}, ...entry } }, damaged });
	const code = (s: StoredPermissions) => effectiveSetting(s, SIGNED_IN_SOURCE, CODE_TOOL, 'changes', true);

	it('asks by default, and Acting as you being Always allow does not cover it', () => {
		expect(code(stored({}))).toBe('ask');
		expect(code(stored({ groups: { changes: 'allow' } }))).toBe('ask');
		expect(effectiveSetting(stored({ groups: { changes: 'allow' } }), SIGNED_IN_SOURCE, 'browser_click', 'changes', true)).toBe('allow');
		expect(effectiveSetting({ connectors: {}, damaged: false }, SIGNED_IN_SOURCE, CODE_TOOL, 'changes', true)).toBe('ask');
	});

	it('its own level is the choice; Blocked on Acting OR on Reading blocks it whatever it says; a damaged file blocks it', () => {
		expect(code(stored({ levels: { [CODE_TOOL]: 'allow' } }))).toBe('allow');
		expect(code(stored({ groups: { changes: 'allow' }, levels: { [CODE_TOOL]: 'blocked' } }))).toBe('blocked');
		expect(code(stored({ groups: { changes: 'blocked' }, levels: { [CODE_TOOL]: 'allow' } }))).toBe('blocked');
		expect(code(stored({ groups: { reads: 'blocked' }, levels: { [CODE_TOOL]: 'allow' } }))).toBe('blocked'); // Reading Blocked blocks running code too
		expect(code(stored({ groups: { changes: 'allow', reads: 'ask' }, levels: { [CODE_TOOL]: 'allow' } }))).toBe('allow');
		expect(code(stored({ levels: { [CODE_TOOL]: 'allow' } }, true))).toBe('blocked');
	});

	it('an older file with a per-tool entry for it is not the level (it asks), except a per-tool Blocked, which still blocks', () => {
		expect(code(stored({ groups: { changes: 'allow' }, tools: { [CODE_TOOL]: 'allow' } }))).toBe('ask');
		expect(code(stored({ tools: { [CODE_TOOL]: 'ask' } }))).toBe('ask');
		expect(code(stored({ tools: { [CODE_TOOL]: 'blocked' } }))).toBe('blocked');
	});

	it('only the signed-in browser has the own level: another connector tool with the same name follows its group', () => {
		const other: StoredPermissions = { connectors: { 'mcp-abc': { defaults: 'added', groups: { changes: 'allow' }, known: {}, tools: {} } }, damaged: false };

		expect(effectiveSetting(other, 'mcp-abc', CODE_TOOL, 'changes')).toBe('allow');
	});
});

describe('a chat grant covers running code on its own site only', () => {
	it('is a decision made in one place: ask becomes run only for code on the granted site', () => {
		const g = grants('bank.test');

		expect(decideSignedIn('ask', use('code'), g).action).toBe('run');
		expect(decideSignedIn('ask', use('code', 'other.test'), g).action).toBe('ask'); // another site still asks
		expect(decideSignedIn('ask', use('code', 'bank.test.evil.example'), g).action).toBe('ask'); // not a prefix or suffix match
		expect(decideSignedIn('ask', use('code', 'evil-bank.test'), g).action).toBe('ask');
	});

	it('never covers reading, opening, clicking or typing, even on its own site: a grant does not skip the Reading approval', () => {
		for (const kind of ['read', 'open', 'act'] as const) expect(decideSignedIn('ask', use(kind), grants('bank.test')).action, kind).toBe('ask');

		expect(chatGrantLabel(use('code'))).not.toMatch(/read/i); // and the label does not promise it
	});

	it('ignores a leading www., case, and never matches an unknown site', () => {
		expect(decideSignedIn('ask', use('code', 'www.bank.test'), grants('bank.test')).action).toBe('run');
		expect(decideSignedIn('ask', use('code', 'BANK.test'), grants('www.bank.test')).action).toBe('run');
		expect(decideSignedIn('ask', use('code', ''), grants('', 'bank.test')).action).toBe('ask');
		expect(chatGrantLabel(use('code', ''))).toBeNull(); // no site, no chat option
		expect(chatGrantLabel(use('act'))).toBeNull();
	});

	it('Blocked beats a grant, and no grant means the setting decides', () => {
		expect(decideSignedIn('blocked', use('code'), grants('bank.test')).action).toBe('refuse');
		expect(decideSignedIn('blocked', use('read'), grants('bank.test')).action).toBe('refuse');
		expect(decideSignedIn('blocked', use('act'), grants('bank.test')).action).toBe('refuse');
		expect(decideSignedIn('ask', use('code')).action).toBe('ask');
		expect(decideSignedIn('ask', use('code'), new Set()).action).toBe('ask');
	});

	it('the card names the site and says what the grant covers, in plain words', () => {
		expect(chatGrantLabel(use('code'))).toBe('Allow for this chat: run code on bank.test');
		expect(approvedNote('chat', use('code'))).toBe('[Signed-in browser, allowed for this chat: running code as you on bank.test.]');
		expect(CODE_CONFIRM_BODY).toBe('This lets the assistant run its own code on any site where you are signed in, without asking. That code can read and send anything you can: messages, posts, purchases.');
	});
});

describe('the one switch: Always allow everything in the signed-in browser', () => {
	const stored = (entry: Partial<StoredPermissions['connectors'][string]> = {}): StoredPermissions => ({
		connectors: { [SIGNED_IN_SOURCE]: { defaults: 'strict', groups: {}, known: { browser_click: 'changes', browser_eval: 'changes', browser_snapshot: 'reads' }, tools: {}, ...entry } },
		damaged: false
	});
	const setting = (s: StoredPermissions, tool: string, group: 'reads' | 'changes') => effectiveSetting(s, SIGNED_IN_SOURCE, tool, group, true);
	const TOOLS: [string, 'reads' | 'changes'][] = [['browser_snapshot', 'reads'], ['browser_click', 'changes'], ['browser_open', 'changes'], [CODE_TOOL, 'changes']];

	it('off: today\'s behaviour (everything asks)', () => {
		for (const [tool, group] of TOOLS) expect(setting(stored(), tool, group), tool).toBe('ask');
	});

	it('on: reading, opening, acting and running code all run with no card', () => {
		for (const [tool, group] of TOOLS) {
			const decision = decideSignedIn(setting(stored({ everything: true }), tool, group), use(tool === CODE_TOOL ? 'code' : 'act'));

			expect(decision, tool).toEqual({ action: 'run', by: 'setting' });
		}
	});

	it('a blocked level still refuses, whatever the switch says', () => {
		expect(setting(stored({ everything: true, groups: { changes: 'blocked' } }), 'browser_click', 'changes')).toBe('blocked');
		expect(setting(stored({ everything: true, groups: { changes: 'blocked' } }), CODE_TOOL, 'changes')).toBe('blocked');
		expect(setting(stored({ everything: true, groups: { reads: 'blocked' } }), CODE_TOOL, 'changes')).toBe('blocked');
		expect(setting(stored({ everything: true, groups: { reads: 'blocked' } }), 'browser_snapshot', 'reads')).toBe('blocked');
		expect(decideSignedIn('blocked', use('code')).action).toBe('refuse');
		expect(setting({ ...stored({ everything: true }), damaged: true }, CODE_TOOL, 'changes')).toBe('blocked');
	});

	it('a Blocked running-code level still refuses, whatever the switch says', () => {
		const blockedCode = stored({ everything: true, levels: { [CODE_TOOL]: 'blocked' } });

		expect(setting(blockedCode, CODE_TOOL, 'changes')).toBe('blocked');
		expect(setting(blockedCode, 'browser_click', 'changes')).toBe('allow');
		expect(setting(blockedCode, 'browser_snapshot', 'reads')).toBe('allow');
	});

	it('is kept when the store file is read again (a new chat or a restart reads the same file)', () => {
		const raw = { connectors: { [SIGNED_IN_SOURCE]: { defaults: 'strict', everything: true, groups: {}, known: {}, tools: {} } }, damaged: false };
		const parsed = parseStored(JSON.parse(JSON.stringify(raw)));

		expect(setting(parsed, CODE_TOOL, 'changes')).toBe('allow');
		expect(setting(parseStored({ connectors: { [SIGNED_IN_SOURCE]: { defaults: 'strict', groups: {}, known: {}, tools: {} } }, damaged: false }), CODE_TOOL, 'changes')).toBe('ask');
	});

	it('is never read for another connector', () => {
		const other: StoredPermissions = { connectors: { google: { defaults: 'strict', everything: true, groups: {}, known: {}, tools: {} } }, damaged: false };

		expect(effectiveSetting(other, 'google', 'sheets_update', 'changes', true)).toBe('ask');
	});

	it('the card says why it asked, one plain line', () => {
		expect(signedInWhy('code')).toBe('Running code is a separate permission from reading and acting.');
		expect(signedInWhy('act')).toMatch(/separate permission/);
		expect(signedInWhy('read')).toMatch(/separate permission/);
	});
});
