// The signed-in browser gate as it is really wired: the agentic loop (executeTool), the pending-permission gate (gates.svelte.ts), the
// permission store and the browser service, with only the desktop and the chat store's network calls replaced. Each test names a trap.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/database.service.ts', () => ({ DatabaseService: {} }));
vi.mock('#lib/utils/cap-img-size.ts', () => ({ capImageDataURLSize: async (url: string) => url }));

const run = vi.hoisted(() => ({ appTabUrl: vi.fn(), chatHasAppTab: vi.fn(), executeBrowserTool: vi.fn(), logEvent: vi.fn(), putPermissions: vi.fn() }));

vi.mock('#lib/services/browser.service.ts', () => ({ appTabUrl: run.appTabUrl, chatHasAppTab: run.chatHasAppTab, executeBrowserTool: run.executeBrowserTool }));
vi.mock('#lib/services/runlog.ts', async (original) => ({ ...(await original<object>()), logEvent: run.logEvent }));
vi.mock('#lib/services/connector-permissions.service.ts', async (original) => ({ ...(await original<object>()), putPermissions: run.putPermissions }));

import { MessageRole, ToolPermissionDecision, ToolSource } from '#lib/enums/index.ts';
import { ChatService } from '#lib/services/chat.service.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { permissionsStore } from '#lib/stores/permissions.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { AgenticFlowCallbacks } from '#lib/types/agentic.js';
import type { ApiChatMessageData } from '#lib/types/api.js';
import type { DatabaseMessage } from '#lib/types/database.js';
import { effectiveSetting, type PermissionSetting, type StoredPermissions } from '#lib/utils/connector-permissions.ts';
import { SIGNED_IN_REJECTED, UNREADABLE_ARGS } from '#lib/utils/signed-in-access.ts';

const CONV = 'conv-signed-in';
const MESSAGES: ApiChatMessageData[] = [{ content: 'hi', role: MessageRole.USER }];

type Turn = (options: { onToolCallChunk?: (serialized: string) => void; onChunk?: (chunk: string) => void }) => void;

const call = (name: string, args: string, id = 'c1') => JSON.stringify([{ function: { arguments: args, name }, id }]);

function results() {
	const created: unknown[][] = [];
	const callbacks: AgenticFlowCallbacks = {
		createAssistantMessage: async () => ({ id: 'a' }) as DatabaseMessage,
		createToolResultMessage: async (...args: unknown[]) => {
			created.push(args);

			return { id: 'm' } as DatabaseMessage;
		},
		onAssistantTurnComplete: async () => {},
		onChunk: () => {},
		onError: () => {},
		onFlowComplete: () => {},
		onReasoningChunk: () => {},
		onToolCallsStreaming: () => {},
		onTurnComplete: () => {},
		updateToolResultMessage: async () => {}
	};

	return { callbacks, text: (n = 0) => String(created[n]?.[1] ?? '') };
}

/** One tool turn per scripted call, then a plain answer. */
function script(...calls: string[]) {
	const turns: Turn[] = [...calls.map((c): Turn => (o) => o.onToolCallChunk?.(c)), (o) => o.onChunk?.('done')];

	let n = 0;

	vi.spyOn(ChatService, 'sendMessage').mockImplementation(async (_m, options) => {
		turns[n++]?.(options as Parameters<Turn>[0]);
	});
}

function setting(value: PermissionSetting) {
	vi.spyOn(connectorPermissions, 'check').mockResolvedValue(value);
	vi.spyOn(connectorPermissions, 'refresh').mockResolvedValue(null);
}

const flow = (callbacks: AgenticFlowCallbacks) => agenticStore.runAgenticFlow({ callbacks, conversationId: CONV, messages: MESSAGES });
const pending = () => agenticStore.getPendingPermissionRequest(CONV);

beforeEach(() => {
	vi.restoreAllMocks();
	run.appTabUrl.mockReset().mockResolvedValue('');
	run.chatHasAppTab.mockReset().mockResolvedValue(true); // the chat already has a tab in the visible browser: no first-use card unless a test says otherwise
	run.executeBrowserTool.mockReset().mockResolvedValue({ content: 'PAGE', isError: false });
	run.putPermissions.mockReset().mockResolvedValue({});
	run.logEvent.mockReset();
	agenticStore.clearSession(CONV);
	vi.stubGlobal('window', { desktop: { browser: { run: vi.fn() } } }); // the desktop app: a visible browser exists (the no-bridge case is its own test below)
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(ChatService, 'normalizeMessagesForApi').mockImplementation(async (m) => m as ApiChatMessageData[]);
	vi.spyOn(toolsStore, 'fetchServerTools').mockResolvedValue();
	vi.spyOn(toolsStore, 'getToolServerLabel').mockReturnValue('Browser');
	vi.spyOn(toolsStore, 'getPermissionKey').mockReturnValue('tool-key');
	vi.spyOn(toolsStore, 'getToolSource').mockReturnValue(ToolSource.BROWSER);
	vi.spyOn(toolsStore, 'getEnabledToolsForLLM').mockReturnValue(['browser_open', 'browser_snapshot', 'browser_click', 'browser_eval', 'browser_tabs'].map((name) => ({ function: { name, parameters: {} }, type: 'function' })));
	vi.spyOn(permissionsStore, 'hasTool').mockReturnValue(true); // an old per-tool "always allow" in this app must NOT let a signed-in call through
});

afterEach(() => vi.unstubAllGlobals());

describe('the signed-in browser gate, as wired', () => {
	it('with no desktop bridge (a phone) an app open shows NO signed-in card, whatever the level, and goes to the background browser', async () => {
		vi.stubGlobal('window', {});

		for (const level of ['ask', 'allow'] as const) {
			run.executeBrowserTool.mockClear();
			setting(level);
			script(call('browser_open', '{"url":"https://mail.test/inbox","where":"app"}'));
			await flow(results().callbacks);

			expect(pending(), level).toBeNull();
			expect(run.executeBrowserTool, level).toHaveBeenCalledTimes(1);
			expect(run.executeBrowserTool.mock.calls[0][4], level).toBeUndefined(); // no approved site: nothing signed in was approved
			expect(run.executeBrowserTool.mock.calls[0][5], level).toBe('no-bridge');
		}
	});

	it('a fallback result never gets the signed-in approval line, even under Always allow', async () => {
		setting('allow');
		run.executeBrowserTool.mockResolvedValue({ content: '[Margin] Your browser is not available here (it is not running); I used the background browser, which is signed out.\nBrowser error: refused', fallback: true, isError: true });
		script(call('browser_open', '{"url":"https://mail.test/inbox","where":"app"}'));
		const { callbacks, text } = results();

		await flow(callbacks);
		expect(text()).not.toContain('[Signed-in browser');
		expect(text()).toContain('Your browser is not available here');
	});

	it('Always allow, no tab yet: the first-use card asks; Allow once runs it with the approved site and saves nothing', async () => {
		setting('allow');
		run.chatHasAppTab.mockResolvedValue(false);
		script(call('browser_open', '{"url":"https://mail.test/inbox","where":"app"}'));
		const { callbacks, text } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ firstUse: true, host: 'mail.test', kind: 'open' }));
		expect(run.executeBrowserTool).not.toHaveBeenCalled();
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ONCE);
		await done;

		expect(run.executeBrowserTool.mock.calls[0][4]).toBe('mail.test');
		expect(run.executeBrowserTool.mock.calls[0][5]).toBeUndefined();
		expect(text()).toMatch(/^\[Signed-in browser, allowed once/);
		expect(run.putPermissions).not.toHaveBeenCalled();
	});

	it('Use the background browser: the open is handed the chose-background fallback, and it is NOT a rejection (the next open asks again)', async () => {
		setting('allow');
		run.chatHasAppTab.mockResolvedValue(false);
		script(call('browser_open', '{"url":"https://mail.test","where":"app"}', 'c1'), call('browser_open', '{"url":"https://other.test","where":"app"}', 'c2'));
		const { callbacks, text } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn?.firstUse).toBe(true));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await vi.waitFor(() => expect(run.executeBrowserTool).toHaveBeenCalledTimes(1));

		expect(run.executeBrowserTool.mock.calls[0][5]).toBe('chose-background');
		expect(text(0)).not.toBe(SIGNED_IN_REJECTED);
		await vi.waitFor(() => expect(pending()?.signedIn?.firstUse).toBe(true)); // the second open asks again
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ONCE);
		await done;
	});

	it('a background open is not gated and carries no approved site', async () => {
		setting('ask');
		script(call('browser_open', '{"url":"https://example.com"}'));
		await flow(results().callbacks);

		expect(run.executeBrowserTool).toHaveBeenCalledTimes(1);
		expect(run.executeBrowserTool.mock.calls[0][4]).toBeUndefined();
	});

	it('Needs approval: an open into the signed-in browser waits, and runs ONCE with the approved site', async () => {
		setting('ask');
		script(call('browser_open', '{"url":"https://mail.test/inbox","where":"app"}'));
		const { callbacks, text } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'mail.test', kind: 'open' }));
		expect(run.executeBrowserTool).not.toHaveBeenCalled(); // nothing ran while it waits, even with an old per-tool "always" in the app
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ONCE);
		await done;

		expect(run.executeBrowserTool).toHaveBeenCalledTimes(1);
		expect(run.executeBrowserTool.mock.calls[0][4]).toBe('mail.test'); // the desktop is told which site was approved
		expect(text()).toMatch(/^\[Signed-in browser, allowed once/);
		expect(run.putPermissions).not.toHaveBeenCalled();
	});

	it('Reject: nothing runs, the model is told, and the same run is not asked again', async () => {
		setting('ask');
		script(call('browser_open', '{"url":"https://mail.test","where":"app"}', 'c1'), call('browser_open', '{"url":"https://other.test","where":"app"}', 'c2'));
		const { callbacks, text } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await done;

		expect(run.executeBrowserTool).not.toHaveBeenCalled();
		expect(text(0)).toBe(SIGNED_IN_REJECTED);
		expect(text(1)).toBe(SIGNED_IN_REJECTED); // the second call was refused without a second card
	});

	it('Blocked: refused with no card and nothing run', async () => {
		setting('blocked');
		run.appTabUrl.mockResolvedValue('https://mail.test/');
		script(call('browser_snapshot', '{"tab":"app-1"}'));
		const { callbacks, text } = results();

		await flow(callbacks);

		expect(run.executeBrowserTool).not.toHaveBeenCalled();
		expect(text()).toMatch(/blocked/i);
	});

	it('Always allow on a READ card saves the reading level only, never acting', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://mail.test/inbox'); // the tab's site is looked up from the tab number
		script(call('browser_snapshot', '{"tab":"app-1"}'));
		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'mail.test', kind: 'read' }));
		expect(run.appTabUrl.mock.calls[0][0]).toBe('app-1');
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALWAYS);
		await done;

		expect(run.putPermissions).toHaveBeenCalledTimes(1);
		expect(run.putPermissions.mock.calls[0].slice(0, 2)).toEqual(['signed_in_browser', { groups: { reads: 'allow' } }]);
		expect(run.executeBrowserTool.mock.calls[0][4]).toBe('mail.test');
	});

	it('Always allow on a click card saves acting (and reading), for the tab\'s own site', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_click', '{"tab":"app-2","ref":3}'));
		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'bank.test', kind: 'act' }));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALWAYS);
		await done;

		expect(run.putPermissions.mock.calls[0][1]).toEqual({ groups: { changes: 'allow', reads: 'allow' } });
	});

	it('running code at Needs approval asks, and Allow once runs that call only', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"document.cookie"}'));
		const { callbacks, text } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'bank.test', kind: 'code' }));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ONCE);
		await done;

		expect(run.putPermissions).not.toHaveBeenCalled();
		expect(run.executeBrowserTool).toHaveBeenCalledTimes(1);
		expect(run.executeBrowserTool.mock.calls[0][4]).toBe('bank.test'); // still bound to the site named on the card
		expect(text()).toMatch(/^\[Signed-in browser, allowed once/);
	});

	it('the Always answer on a code card saves ONLY the code level, after which this call runs', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}'));
		const { callbacks, text } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'bank.test', kind: 'code' }));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALWAYS);
		await done;

		expect(run.putPermissions).toHaveBeenCalledTimes(1);
		expect(run.putPermissions.mock.calls[0].slice(0, 2)).toEqual(['signed_in_browser', { tools: { browser_eval: 'allow' } }]);
		expect(run.executeBrowserTool).toHaveBeenCalledTimes(1);
		expect(text()).toMatch(/^\[Signed-in browser, always allowed \(now saved\)/);
	});

	it('Allow for this chat: the next code call on that site runs with no card; reading it, another site and acting still ask; the grant saves nothing', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}', 'c1'), call('browser_eval', '{"tab":"app-2","js":"2"}', 'c2'), call('browser_snapshot', '{"tab":"app-2"}', 'c3'));
		const { callbacks, text } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'bank.test', kind: 'code' }));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_CHAT);
		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'bank.test', kind: 'read' })); // c2 ran with no card: reading is the next card
		expect(run.executeBrowserTool).toHaveBeenCalledTimes(2);
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await done;

		expect(text(0)).toMatch(/^\[Signed-in browser, allowed for this chat/);
		expect(text(1)).toMatch(/^\[Signed-in browser, allowed for this chat/);
		expect(run.putPermissions).not.toHaveBeenCalled();
		expect(run.executeBrowserTool.mock.calls.every((c) => c[4] === 'bank.test')).toBe(true);
	});

	it('a chat grant does not cover acting either: a click on the granted site asks', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}', 'c1'), call('browser_click', '{"tab":"app-2","ref":1}', 'c2'));
		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn?.kind).toBe('code'));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_CHAT);
		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'bank.test', kind: 'act' }));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await done;
	});

	it('a chat grant is for its site: code on another site asks', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValueOnce('https://bank.test/a').mockResolvedValue('https://other.test/');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}', 'c1'), call('browser_eval', '{"tab":"app-3","js":"2"}', 'c2'));
		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn?.host).toBe('bank.test'));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_CHAT);
		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'other.test', kind: 'code' }));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await done;

		expect(run.executeBrowserTool).toHaveBeenCalledTimes(1);
	});

	it('a chat grant never reaches another chat (the first chat is NOT cleared first)', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}'));
		const first = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_CHAT);
		await first;
		script(call('browser_eval', '{"tab":"app-2","js":"2"}'));
		const again = agenticStore.runAgenticFlow({ callbacks: results().callbacks, conversationId: 'conv-other', messages: MESSAGES });

		await vi.waitFor(() => expect(agenticStore.getPendingPermissionRequest('conv-other')?.signedIn).toEqual({ host: 'bank.test', kind: 'code' }));
		agenticStore.resolvePermission('conv-other', ToolPermissionDecision.DENY);
		await again;
		agenticStore.clearSession('conv-other');
	});

	it('the grant is cleaned up with its chat (clearSession is what a deleted chat calls)', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}'));
		const first = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_CHAT);
		await first;
		agenticStore.clearSession(CONV);
		script(call('browser_eval', '{"tab":"app-2","js":"2"}'));
		const again = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'bank.test', kind: 'code' }));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await again;
	});

	it('the grant ends when the run-code level changes', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}'));
		const first = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_CHAT);
		await first;
		connectorPermissions.codeEpoch += 1; // what the permission store does when the store's answer for running code differs from the last one
		script(call('browser_eval', '{"tab":"app-2","js":"2"}'));
		const again = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()?.signedIn).toEqual({ host: 'bank.test', kind: 'code' }));
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await again;
	});

	it('Reading Blocked + running code Always allow is refused with no card (the real rule, not a canned answer)', async () => {
		const held: StoredPermissions = { connectors: { signed_in_browser: { defaults: 'strict', groups: { reads: 'blocked' }, known: {}, levels: { browser_eval: 'allow' }, tools: {} } }, damaged: false };

		vi.spyOn(connectorPermissions, 'check').mockImplementation(async (source, tool, unknown, _signal, strict) => effectiveSetting(held, source, tool, unknown, strict));
		vi.spyOn(connectorPermissions, 'refresh').mockResolvedValue(null);
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}'));
		const { callbacks, text } = results();

		await flow(callbacks);

		expect(pending()).toBeNull();
		expect(run.executeBrowserTool).not.toHaveBeenCalled();
		expect(text()).toMatch(/blocked/i);
	});

	it('Blocked refuses even on a granted site, with no card', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}', 'c1'));
		const first = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_CHAT);
		await first;
		setting('blocked');
		script(call('browser_eval', '{"tab":"app-2","js":"2"}', 'c2'));
		const { callbacks, text } = results();

		await flow(callbacks);

		expect(pending()).toBeNull();
		expect(run.executeBrowserTool).toHaveBeenCalledTimes(1);
		expect(text()).toMatch(/blocked/i);
	});

	it('Reject on a code card: nothing ran and the model is told', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}'));
		const { callbacks, text } = results();
		const done = flow(callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.DENY);
		await done;

		expect(run.executeBrowserTool).not.toHaveBeenCalled();
		expect(text()).toBe(SIGNED_IN_REJECTED);
	});

	it('running code that the saved level allows runs with no card, and says it was the setting', async () => {
		setting('allow');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"1"}'));
		const { callbacks, text } = results();

		await flow(callbacks);

		expect(pending()).toBeNull();
		expect(run.executeBrowserTool.mock.calls[0][4]).toBe('bank.test');
		expect(text()).toMatch(/in your settings/);
	});

	it('the log says which level was used and never the code', async () => {
		setting('ask');
		run.appTabUrl.mockResolvedValue('https://bank.test/a');
		script(call('browser_eval', '{"tab":"app-2","js":"SECRETCODE"}'));
		const done = flow(results().callbacks);

		await vi.waitFor(() => expect(pending()).not.toBeNull());
		agenticStore.resolvePermission(CONV, ToolPermissionDecision.ALLOW_CHAT);
		await done;

		const logged = JSON.stringify(run.logEvent.mock.calls);

		expect(run.logEvent.mock.calls.some((c) => c[0] === 'tool.signed_in_chat' && c[2]?.kind === 'code' && c[2]?.host === 'bank.test')).toBe(true);
		expect(logged).not.toMatch(/SECRETCODE/);
	});

	it('Always allow set: a read runs with no card and the result says it was the setting', async () => {
		setting('allow');
		run.appTabUrl.mockResolvedValue('https://mail.test/');
		script(call('browser_snapshot', '{"tab":"app-1"}'));
		const { callbacks, text } = results();

		await flow(callbacks);

		expect(pending()).toBeNull();
		expect(run.executeBrowserTool.mock.calls[0][4]).toBe('mail.test');
		expect(text()).toMatch(/in your settings/);
	});

	it('a browser call whose arguments are JSON null, a list or broken is refused, not run, and does not throw', async () => {
		setting('allow');

		for (const raw of ['null', '[]', '{broken']) {
			run.executeBrowserTool.mockClear();
			agenticStore.clearSession(CONV);
			script(call('browser_open', raw));
			const { callbacks, text } = results();

			await flow(callbacks);
			expect(run.executeBrowserTool, raw).not.toHaveBeenCalled();
			expect(text(), raw).toBe(UNREADABLE_ARGS);
		}
	});
});
