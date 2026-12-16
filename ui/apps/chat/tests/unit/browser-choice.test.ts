// "Use your signed-in browser?": the show rule, every skip rule, the phrase rule, the gate (with the one read of this chat's tabs), and the grant.
import { ContentPartType, ToolPermissionDecision } from '#lib/enums/index.ts';
import { gateFirstUse, latestUserText, settleFirstUse } from '#lib/services/browser-choice-gate.ts';
import { signedInFirstUse } from '#lib/stores/signed-in-first-use.svelte.ts';
import type { ApiChatMessageData } from '#lib/types/api.d.ts';
import { firstUseAsk, type FirstUseInput, mentionsOwnBrowser } from '#lib/utils/browser-choice.ts';
import { SIGNED_IN_BLOCKED, type SignedInDecision, type SignedInUse } from '#lib/utils/signed-in-access.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ epoch: 0, everything: false, tabs: [] as { tab: number }[], tabsCalls: [] as { chat: string }[], tabsThrow: false }));

vi.mock('#lib/stores/connector-permissions.svelte.ts', () => ({
	connectorPermissions: {
		get changesEpoch() {
			return state.epoch;
		},
		get stored() {
			return { connectors: { signed_in_browser: { everything: state.everything } }, damaged: false };
		}
	}
}));
vi.mock('#lib/services/browser.service.ts', () => ({
	chatHasAppTab: async (chat: string) => {
		state.tabsCalls.push({ chat });

		if (state.tabsThrow) return null;

		return state.tabs.length > 0;
	}
}));

const runBySetting: SignedInDecision = { action: 'run', by: 'setting' };
const base: FirstUseInput = { chatGranted: false, chatHasTab: false, decision: runBySetting, everything: false, hasBridge: true, toolName: 'browser_open', userText: 'check the shop for me', where: 'app' };
const ask = (over: Partial<FirstUseInput> = {}) => firstUseAsk({ ...base, ...over });

describe('the show rule', () => {
	it('asks for a where=app open that would run on Always allow', () => expect(ask()).toBe(true));

	it('never for the background browser, another tool, or a call that is not a signed-in one', () => {
		expect(ask({ where: 'background' })).toBe(false);
		expect(ask({ where: undefined })).toBe(false);
		expect(ask({ toolName: 'browser_go' })).toBe(false);
		expect(ask({ toolName: 'browser_snapshot' })).toBe(false);
		expect(ask({ decision: null })).toBe(false);
	});

	it('Needs approval keeps its own card (nobody is asked twice); Blocked refuses; a chat grant of the other kind is not this', () => {
		expect(ask({ decision: { action: 'ask' } })).toBe(false);
		expect(ask({ decision: { action: 'refuse', message: SIGNED_IN_BLOCKED } })).toBe(false);
		expect(ask({ decision: { action: 'run', by: 'chat' } })).toBe(false);
	});
});

describe('every skip rule', () => {
	it('the everything switch', () => expect(ask({ everything: true })).toBe(false));
	it('no desktop bridge (the open falls back, no card for a browser that is not there)', () => expect(ask({ hasBridge: false })).toBe(false));
	it('this chat has Allow for this chat', () => expect(ask({ chatGranted: true })).toBe(false));
	it('this chat already has an app tab', () => expect(ask({ chatHasTab: true })).toBe(false));
	it('an unknown tab count (null) still asks: never a silent use because a read failed', () => expect(ask({ chatHasTab: null })).toBe(true));
	it('the person named their browser in their message', () => expect(ask({ userText: 'open it in my browser' })).toBe(false));
});

describe('mentionsOwnBrowser', () => {
	it.each([
		'open it in my browser',
		'Use MY OWN browser please',
		'my signed-in browser',
		'the visible browser',
		'the app browser',
		"the browser I'm logged in",
		'the browser I am signed in',
		"where I’m logged in",
		"use Margin's browser",
		'clear my browser history' // matches, and that is accepted: they already speak of their browser
	])('matches %s', (text) => expect(mentionsOwnBrowser(text)).toBe(true));

	it.each(['open it in a browser', 'the browser', 'use the browser to look it up', 'mybrowser', 'a browser I like', ''])('does not match %s', (text) => expect(mentionsOwnBrowser(text)).toBe(false));
});

describe('latestUserText reads only the person’s own message', () => {
	it('the last user message, its text parts only; never a tool result', () => {
		const messages: ApiChatMessageData[] = [
			{ content: 'first', role: 'user' },
			{ content: 'my browser please', role: 'tool' },
			{ content: [{ text: 'open', type: ContentPartType.TEXT }, { image_url: { url: 'x' }, type: ContentPartType.IMAGE_URL }, { text: 'it', type: ContentPartType.TEXT }], role: 'user' },
			{ content: 'my browser', role: 'assistant' }
		];

		expect(latestUserText(messages)).toBe('open  it');
		expect(latestUserText([])).toBe('');
	});
});

const open: SignedInUse = { host: 'shop.example.com', kind: 'open' };
const chat = 'chat-1';

beforeEach(() => {
	state.epoch = 0;
	state.everything = false;
	state.tabs = [];
	state.tabsCalls = [];
	state.tabsThrow = false;
	signedInFirstUse.keepOnly(null);
	signedInFirstUse.forget(chat);
	vi.stubGlobal('window', { desktop: { browser: { run: vi.fn() } } });
});
afterEach(() => vi.unstubAllGlobals());

describe('the gate', () => {
	it('turns a silent open into an ask with firstUse set, and reads this chat’s tabs once', async () => {
		const out = await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, chat);

		expect(out.decision).toEqual({ action: 'ask' });
		expect(out.use).toEqual({ ...open, firstUse: true });
		expect(state.tabsCalls).toEqual([{ chat }]);
	});

	it('passes everything else through untouched, without reading tabs', async () => {
		for (const [tool, args, decision] of [
			['browser_open', { where: 'background' }, runBySetting],
			['browser_open', { where: 'app' }, { action: 'ask' }],
			['browser_open', { where: 'app' }, { action: 'refuse', message: SIGNED_IN_BLOCKED }],
			['browser_snapshot', { tab: 'app-1' }, runBySetting]
		] as const) {
			const out = await gateFirstUse(tool, args, tool === 'browser_snapshot' ? { host: 'a.com', kind: 'read' } : open, decision, chat);

			expect(out.decision).toEqual(decision);
			expect(out.use?.firstUse).toBeUndefined();
		}

		expect(state.tabsCalls).toEqual([]);
	});

	it('skips when this chat already has an app tab', async () => {
		state.tabs = [{ tab: 1 }];

		expect((await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, chat)).decision).toEqual(runBySetting);
	});

	it('skips on the everything switch and when the person named their browser', async () => {
		state.everything = true;

		expect((await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, chat)).decision).toEqual(runBySetting);

		state.everything = false;
		signedInFirstUse.noteUser(chat, 'please use my browser');

		expect((await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, chat)).decision).toEqual(runBySetting);
	});

	it('a draft chat (no id) asks, with no tab read', async () => {
		const out = await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, null);

		expect(out.decision).toEqual({ action: 'ask' });
		expect(state.tabsCalls).toEqual([]);
	});

	it('no desktop bridge: no card', async () => {
		vi.stubGlobal('window', {});

		expect((await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, chat)).decision).toEqual(runBySetting);
	});
});

describe('the answer and the grant', () => {
	const card: SignedInUse = { ...open, firstUse: true };

	it('Allow once and any other answer run this call only, with no grant', () => {
		expect(settleFirstUse(card, ToolPermissionDecision.ONCE, chat, chat)).toEqual({ how: 'once', permission: ToolPermissionDecision.ONCE });
		expect(settleFirstUse(card, ToolPermissionDecision.ALWAYS, chat, chat)?.how).toBe('once');
		expect(settleFirstUse(card, ToolPermissionDecision.ALWAYS_EVERYTHING, chat, chat)?.how).toBe('once');
		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);
	});

	it('Allow for this chat starts the grant for the CALLING chat, only while it is on screen', async () => {
		expect(settleFirstUse(card, ToolPermissionDecision.ALLOW_CHAT, chat, 'another')).toEqual({ how: 'once', permission: ToolPermissionDecision.ONCE });
		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);

		expect(settleFirstUse(card, ToolPermissionDecision.ALLOW_CHAT, chat, chat)).toEqual({ how: 'chat', permission: ToolPermissionDecision.ONCE });
		expect(signedInFirstUse.allowed(chat, 0)).toBe(true);
		expect(signedInFirstUse.allowed('another', 0)).toBe(false); // per chat

		// and then no second card in this chat
		expect((await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, chat)).decision).toEqual(runBySetting);
		expect((await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, 'another')).decision).toEqual({ action: 'ask' });
	});

	it('Use the background browser runs the open hidden and is not a rejection', () => {
		expect(settleFirstUse(card, ToolPermissionDecision.DENY, chat, chat)).toEqual({ fallbackWhy: 'chose-background', how: null, permission: ToolPermissionDecision.ONCE });
		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);
	});

	it('a forged answer on another card does nothing: only a card this gate made can start the grant', () => {
		const code: SignedInUse = { host: 'a.com', kind: 'code' };

		for (const other of [undefined, null, open, code]) {
			expect(settleFirstUse(other, ToolPermissionDecision.ALLOW_CHAT, chat, chat)).toBeNull();
			expect(settleFirstUse(other, ToolPermissionDecision.DENY, chat, chat)).toBeNull();
		}

		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);
	});

	it('the grant ends on a chat switch, a new chat, forget (delete), Ask again (revoke), and a change of the Acting as you level', async () => {
		signedInFirstUse.allow(chat, 0);
		signedInFirstUse.keepOnly('another');

		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);

		signedInFirstUse.allow(chat, 0);
		signedInFirstUse.keepOnly(null);

		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);

		signedInFirstUse.allow(chat, 0);
		signedInFirstUse.revoke(chat);

		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);

		signedInFirstUse.allow(chat, 0);
		signedInFirstUse.forget(chat);

		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);

		signedInFirstUse.allow(chat, 0);
		state.epoch = 1; // the level was changed since

		expect((await gateFirstUse('browser_open', { where: 'app' }, open, runBySetting, chat)).decision).toEqual({ action: 'ask' });
	});
});
