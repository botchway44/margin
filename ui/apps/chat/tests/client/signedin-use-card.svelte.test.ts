// "Use your signed-in browser?": one question, one line, three answers; the Ask again line; and the existing signed-in card keeps its own look (the routing between them is in ChatMessageAgentTrace and is covered by the e2e).
import ChatMessageActionCardPermissionRequest from '#lib/components/app/chat/ChatMessages/ChatMessageActions/ChatMessageActionCard/ChatMessageActionCardPermissionRequest.svelte';
import SignedInUseCard from '#lib/components/app/chat/ChatMessages/ChatMessageActions/ChatMessageActionCard/SignedInUseCard.svelte';
import SignedInUseLine from '#lib/components/app/chat/ChatScreen/SignedInUseLine.svelte';
import { ToolPermissionDecision } from '#lib/enums/index.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { signedInFirstUse } from '#lib/stores/signed-in-first-use.svelte.ts';
import type { PermissionSetting, StoredPermissions } from '#lib/utils/connector-permissions.ts';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const held = vi.hoisted(() => ({ level: 'allow' as PermissionSetting }));

vi.mock('#lib/services/connector-permissions.service.ts', async (original) => ({
	...(await original<object>()),
	getStoredPermissions: async (): Promise<StoredPermissions> => ({
		connectors: { signed_in_browser: { defaults: 'strict', groups: { changes: held.level, reads: 'allow' }, known: {}, tools: {} } },
		damaged: false
	})
}));

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = async () => {
	await tick();
	await new Promise((r) => setTimeout(r, 60));
};

describe('the card', () => {
	it('asks one question with one line and exactly three buttons, none of them an Always', async () => {
		const decisions: ToolPermissionDecision[] = [];

		render(SignedInUseCard, { host: 'shop.example.com', onDecision: (d: ToolPermissionDecision) => decisions.push(d) });
		await settle();

		expect(byId('signedin-use-card')?.textContent).toBe('Use your signed-in browser?');
		expect(byId('signedin-use-line')?.textContent).toBe('To open shop.example.com as you. Background work normally uses the hidden browser, which is signed out.');
		expect(document.querySelectorAll('button').length).toBe(3);
		expect(byId('signedin-use-once')?.textContent).toContain('Allow once');
		expect(byId('signedin-use-chat')?.textContent).toContain('Allow for this chat');
		expect(byId('signedin-use-bg')?.textContent).toContain('Use the background browser');
		expect(document.body.textContent).not.toMatch(/always/i);

		byId('signedin-use-once')?.click();
		byId('signedin-use-chat')?.click();
		byId('signedin-use-bg')?.click();

		expect(decisions).toEqual([ToolPermissionDecision.ONCE, ToolPermissionDecision.ALLOW_CHAT, ToolPermissionDecision.DENY]);
	});

	it('names no site when it cannot be told', async () => {
		render(SignedInUseCard, { host: '', onDecision: () => {} });
		await settle();

		expect(byId('signedin-use-line')?.textContent).toContain('To open a page as you.');
	});

	it('a very long host name is cut to a short text (the wrapping is checked in the e2e, which has the real styles)', async () => {
		render(SignedInUseCard, { host: `${'a'.repeat(300)}.example.com`, onDecision: () => {} });
		await settle();

		const text = byId('signedin-use-line')?.textContent ?? '';

		expect(text).toContain('…');
		expect(text.length).toBeLessThan(260);
	});

	it('the existing signed-in card is untouched: its own testids, Always allow and Reject', async () => {
		render(ChatMessageActionCardPermissionRequest, { managed: true, onDecision: () => {}, serverLabel: '', signedIn: { host: 'a.com', kind: 'open' }, toolName: 'browser_open' });
		await settle();

		expect(byId('signedin-use-card')).toBeNull();
		expect(byId('signedin-card')).not.toBeNull();
		expect(byId('signedin-always')).not.toBeNull();
	});
});

describe('the line above the message box', () => {
	it('shows while the chat is allowed, and Ask again ends it', async () => {
		signedInFirstUse.keepOnly(null);
		signedInFirstUse.allow('line-chat', 0);
		render(SignedInUseLine, { chat: 'line-chat' });
		await settle();

		expect(byId('signedin-use-on')?.textContent).toBe('Your signed-in browser is allowed in this chat.');

		byId('signedin-use-ask-again')?.click();
		await settle();

		expect(byId('signedin-use-on')).toBeNull();
		expect(signedInFirstUse.allowed('line-chat', 0)).toBe(false);
	});

	it('goes away by itself when the Acting as you level changes (the grant is kept only while it stays the same)', async () => {
		held.level = 'allow';
		await connectorPermissions.refresh();
		signedInFirstUse.keepOnly(null);
		signedInFirstUse.allow('level-chat', connectorPermissions.changesEpoch);
		render(SignedInUseLine, { chat: 'level-chat' });
		await settle();

		expect(byId('signedin-use-on')).not.toBeNull();

		held.level = 'ask';
		await connectorPermissions.refresh();
		await settle();

		expect(byId('signedin-use-on')).toBeNull();
		held.level = 'allow';
		await connectorPermissions.refresh();
	});

	it('shows nothing for another chat', async () => {
		signedInFirstUse.allow('mine', 0);
		render(SignedInUseLine, { chat: 'other' });
		await settle();

		expect(byId('signedin-use-on')).toBeNull();
		signedInFirstUse.revoke('mine');
	});
});
