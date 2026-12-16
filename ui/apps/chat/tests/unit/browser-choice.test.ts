// "Use your signed-in browser?": the show rule, every skip rule, the phrase rule (with negations), what counts as the person's own words, the gate, and the grant.
import { AttachmentType, ContentPartType, MessageRole, ToolPermissionDecision } from '#lib/enums/index.ts';
import { firstUseEvent, gateFirstUse, settleFirstUse, typedUserText } from '#lib/services/browser-choice-gate.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { signedInFirstUse } from '#lib/stores/signed-in-first-use.svelte.ts';
import type { DatabaseMessage, DatabaseMessageExtra } from '#lib/types/database.js';
import { firstUseAsk, type FirstUseInput, mentionsOwnBrowser } from '#lib/utils/browser-choice.ts';
import { SIGNED_IN_BLOCKED, type SignedInDecision, type SignedInUse } from '#lib/utils/signed-in-access.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ epoch: 0, everything: false }));

vi.mock('#lib/services/database.service.ts', () => ({ DatabaseService: {} }));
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

const runBySetting: SignedInDecision = { action: 'run', by: 'setting' };
const base: FirstUseInput = { chatGranted: false, decision: runBySetting, everything: false, hasBridge: true, toolName: 'browser_open', userText: 'check the shop for me', where: 'app' };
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

describe('every skip rule (and only these)', () => {
	it('the everything switch', () => expect(ask({ everything: true })).toBe(false));
	it('no desktop bridge (the open falls back, no card for a browser that is not there)', () => expect(ask({ hasBridge: false })).toBe(false));
	it('this chat has Allow for this chat', () => expect(ask({ chatGranted: true })).toBe(false));
	it('the person named their browser in what they typed', () => expect(ask({ userText: 'open it in my browser' })).toBe(false));
	it('a tab being open is NOT a reason: the input has no such field, so a chat with tabs asks like any other', () => expect(Object.keys(base)).not.toContain('chatHasTab'));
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
		'where I’m logged in',
		"use Margin's browser",
		'clear my browser history' // matches, and that is accepted: they already speak of their browser
	])('matches %s', (text) => expect(mentionsOwnBrowser(text)).toBe(true));

	it.each(['open it in a browser', 'the browser', 'use the browser to look it up', 'mybrowser', 'a browser I like', ''])('does not match %s', (text) => expect(mentionsOwnBrowser(text)).toBe(false));

	it.each([
		"don't use my browser",
		'do NOT open it in my browser, use the hidden one',
		'never touch my signed-in browser',
		'not where I am logged in',
		'open it without my browser',
		'use the hidden one instead of my browser',
		'avoid my browser',
		'no, not my browser',
		'please do not use the visible browser',
		"it shouldn't go to the browser I'm logged in",
		'I can’t let you use my browser'
	])('a negation never counts as consent: %s', (text) => {
		expect(mentionsOwnBrowser(text)).toBe(false);
		expect(ask({ userText: text })).toBe(true);
	});
});

describe('typedUserText reads only what the person typed', () => {
	const PHRASE = 'open it in my browser';
	const stored = (content: string, extra: DatabaseMessageExtra[] = [], role: DatabaseMessage['role'] = MessageRole.USER): DatabaseMessage & { extra: DatabaseMessageExtra[] } => ({
		children: [],
		content,
		convId: 'c',
		extra,
		id: `m-${content}-${role}`,
		parent: null,
		role,
		timestamp: 1,
		type: 'text'
	});

	it('the stored message\u2019s own content; an attached file, an MCP resource (and so a selection or a transcript, which ride the same way) are never read', async () => {
		const message = stored('hi', [
			{ content: PHRASE, name: 'a.txt', type: AttachmentType.TEXT },
			{ content: PHRASE, mimeType: 'text/plain', name: 'page', serverName: 's', type: AttachmentType.MCP_RESOURCE, uri: 'u://x' }
		]);

		expect(typedUserText([message])).toBe('hi');
		expect(mentionsOwnBrowser(typedUserText([message]))).toBe(false);
		// the reason: the request WOULD carry the phrase once the message is normalized
		const normalized = await ChatService.normalizeMessagesForApi([message]);

		expect(JSON.stringify(normalized)).toContain(PHRASE);
	});

	it('a request-shaped message (parts, as the normalizing makes them) gives nothing, whatever the parts say', () => {
		expect(typedUserText([{ content: [{ text: PHRASE, type: ContentPartType.TEXT }], role: MessageRole.USER }])).toBe('');
		expect(typedUserText([{ content: PHRASE, role: MessageRole.USER }])).toBe(''); // not the chat's stored message either
		expect(typedUserText([])).toBe('');
	});

	it('the last user message; a tool result or an assistant message with the phrase is never it', () => {
		expect(typedUserText([stored('first'), stored(PHRASE, [], MessageRole.TOOL), stored(PHRASE, [], MessageRole.ASSISTANT)])).toBe('first');
	});
});

const open: SignedInUse = { host: 'shop.example.com', kind: 'open' };
const chat = 'chat-1';

beforeEach(() => {
	state.epoch = 0;
	state.everything = false;
	signedInFirstUse.keepOnly(null);
	signedInFirstUse.forget(chat);
	vi.stubGlobal('window', { desktop: { browser: { run: vi.fn() } } });
});
afterEach(() => vi.unstubAllGlobals());

const gate = (over: { chat?: string | null; args?: Record<string, unknown> } = {}) => gateFirstUse('browser_open', over.args ?? { where: 'app' }, open, runBySetting, over.chat === undefined ? chat : over.chat);

describe('the gate', () => {
	it('turns a silent open into an ask with firstUse set', () => {
		const out = gate();

		expect(out.decision).toEqual({ action: 'ask' });
		expect(out.use).toEqual({ ...open, firstUse: true });
	});

	it('passes everything else through untouched', () => {
		for (const [tool, args, decision] of [
			['browser_open', { where: 'background' }, runBySetting],
			['browser_open', { where: 'app' }, { action: 'ask' }],
			['browser_open', { where: 'app' }, { action: 'refuse', message: SIGNED_IN_BLOCKED }],
			['browser_snapshot', { tab: 'app-1' }, runBySetting]
		] as const) {
			const out = gateFirstUse(tool, args, tool === 'browser_snapshot' ? { host: 'a.com', kind: 'read' } : open, decision, chat);

			expect(out.decision).toEqual(decision);
			expect(out.use?.firstUse).toBeUndefined();
		}
	});

	it('skips on the everything switch and when the person typed their browser', () => {
		state.everything = true;

		expect(gate().decision).toEqual(runBySetting);

		state.everything = false;
		signedInFirstUse.noteUser(chat, 'please use my browser');

		expect(gate().decision).toEqual(runBySetting);

		signedInFirstUse.noteUser(chat, "please don't use my browser");

		expect(gate().decision).toEqual({ action: 'ask' });
	});

	it('a draft chat (no id) asks', () => expect(gate({ chat: null }).decision).toEqual({ action: 'ask' }));

	it('no desktop bridge: no card', () => {
		vi.stubGlobal('window', {});

		expect(gate().decision).toEqual(runBySetting);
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

	it('Allow for this chat starts the grant for the CALLING chat, only while it is on screen', () => {
		expect(settleFirstUse(card, ToolPermissionDecision.ALLOW_CHAT, chat, 'another')).toEqual({ how: 'once', permission: ToolPermissionDecision.ONCE });
		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);

		expect(settleFirstUse(card, ToolPermissionDecision.ALLOW_CHAT, chat, chat)).toEqual({ how: 'chat', permission: ToolPermissionDecision.ONCE });
		expect(signedInFirstUse.allowed(chat, 0)).toBe(true);
		expect(signedInFirstUse.allowed('another', 0)).toBe(false); // per chat

		// and then no second card in this chat, and a card in another
		expect(gate().decision).toEqual(runBySetting);
		expect(gate({ chat: 'another' }).decision).toEqual({ action: 'ask' });
	});

	it('Use the background browser runs the open hidden and is not a rejection', () => {
		expect(settleFirstUse(card, ToolPermissionDecision.DENY, chat, chat)).toEqual({ fallbackWhy: 'chose-background', how: null, permission: ToolPermissionDecision.ONCE });
		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);
	});

	it('the run log names what really happened: the background browser is not a rejection, and a background chat’s "this chat" ran as once', () => {
		const answer = (decision: ToolPermissionDecision, active: string) => settleFirstUse(card, decision, chat, active);

		expect(firstUseEvent(answer(ToolPermissionDecision.DENY, chat)!)).toBe('tool.signed_in_background');
		expect(firstUseEvent(answer(ToolPermissionDecision.ALLOW_CHAT, chat)!)).toBe('tool.signed_in_chat');
		expect(firstUseEvent(answer(ToolPermissionDecision.ALLOW_CHAT, 'another')!)).toBe('tool.signed_in_once');
		expect(firstUseEvent(answer(ToolPermissionDecision.ONCE, chat)!)).toBe('tool.signed_in_once');
	});

	it('a forged answer on another card does nothing: only a card this gate made can start the grant', () => {
		const code: SignedInUse = { host: 'a.com', kind: 'code' };

		for (const other of [undefined, null, open, code]) {
			expect(settleFirstUse(other, ToolPermissionDecision.ALLOW_CHAT, chat, chat)).toBeNull();
			expect(settleFirstUse(other, ToolPermissionDecision.DENY, chat, chat)).toBeNull();
		}

		expect(signedInFirstUse.allowed(chat, 0)).toBe(false);
	});

	it('the grant ends on a chat switch, a new chat, forget (delete), Ask again (revoke), and a change of the Acting as you level', () => {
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

		expect(gate().decision).toEqual({ action: 'ask' });
	});
});
