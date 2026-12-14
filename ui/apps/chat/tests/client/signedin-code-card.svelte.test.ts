// The signed-in browser's run-code card: Allow once, the existing "More allow options" menu with two options, Reject; and the plain-words
// confirmation before "always" is decided. Cancel decides nothing. The other three kinds of card keep their one Always allow button.
import ChatMessageActionCardPermissionRequest from '#lib/components/app/chat/ChatMessages/ChatMessageActions/ChatMessageActionCard/ChatMessageActionCardPermissionRequest.svelte';
import SignedInCodeConfirm from '#lib/components/app/signins/SignedInCodeConfirm.svelte';
import { ToolPermissionDecision } from '#lib/enums/index.ts';
import type { SignedInUse } from '#lib/utils/signed-in-access.ts';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = async () => {
	await tick();
	await new Promise((r) => setTimeout(r, 60));
};

function card(signedIn: SignedInUse) {
	const decisions: ToolPermissionDecision[] = [];
	const view = render(ChatMessageActionCardPermissionRequest, { onDecision: (d: ToolPermissionDecision) => decisions.push(d), serverLabel: '', signedIn, toolName: 'browser_eval' });

	return { decisions, view };
}

async function openMenu() {
	document.querySelector<HTMLElement>('[aria-label="More allow options"]')?.click();
	await settle();
}

describe('the run-code card', () => {
	it('shows one line, Allow once, the More allow options menu and Reject; no loose Always allow button', async () => {
		const { view } = card({ host: 'bank.test', kind: 'code' });

		await settle();

		expect(view.container.querySelector('[data-testid="signedin-line"]')?.textContent).toContain('Run code on bank.test as you');
		expect(byId('permission-allow-once')?.textContent).toContain('Allow once');
		expect(byId('permission-deny')?.textContent).toContain('Reject');
		expect(document.querySelector('[aria-label="More allow options"]')).not.toBeNull();
		expect(byId('signedin-always')).toBeNull();
	});

	it('the menu has two options that say what each covers, and names the site for the chat one', async () => {
		card({ host: 'bank.test', kind: 'code' });
		await settle();
		await openMenu();

		expect(byId('signedin-code-chat')?.textContent).toContain('Allow for this chat: run code on bank.test');
		expect(byId('signedin-code-always')?.textContent).toContain('Always allow running code on all sites');
		expect(document.querySelectorAll('[role="menuitem"]').length).toBe(3); // everything, this chat, always (code)
	});

	it('Allow for this chat is one decision, with no confirmation', async () => {
		const { decisions } = card({ host: 'bank.test', kind: 'code' });

		await settle();
		await openMenu();
		byId('signedin-code-chat')?.click();
		await settle();

		expect(decisions).toEqual([ToolPermissionDecision.ALLOW_CHAT]);
		expect(byId('signedin-code-confirm')).toBeNull();
	});

	it('Always allow asks first in plain words; Cancel decides nothing; Turn on decides ALWAYS', async () => {
		const { decisions } = card({ host: 'bank.test', kind: 'code' });

		await settle();
		await openMenu();
		byId('signedin-code-always')?.click();
		await settle();

		const dialog = byId('signedin-code-confirm');

		expect(dialog?.textContent).toContain('This lets the assistant run its own code on any site where you are signed in, without asking.');
		expect(dialog?.textContent).toContain('messages, posts, purchases');
		expect(decisions).toEqual([]); // nothing is decided by opening the question

		byId('signedin-code-cancel')?.click();
		await settle();

		expect(decisions).toEqual([]);
		expect(byId('signedin-code-confirm')).toBeNull();
		expect(byId('permission-allow-once')).not.toBeNull(); // the card is still there, still undecided

		await openMenu();
		byId('signedin-code-always')?.click();
		await settle();
		byId('signedin-code-turn-on')?.click();
		await settle();

		expect(decisions).toEqual([ToolPermissionDecision.ALWAYS]);
	});

	it('a code card with no known site has no chat option (a grant is for one site)', async () => {
		card({ host: '', kind: 'code' });
		await settle();
		await openMenu();

		expect(byId('signedin-code-chat')).toBeNull();
		expect(byId('signedin-code-always')).not.toBeNull();
	});

	it('Allow once and Reject decide at once', async () => {
		const { decisions } = card({ host: 'bank.test', kind: 'code' });

		await settle();
		byId('permission-allow-once')?.click();
		byId('permission-deny')?.click();
		await settle();

		expect(decisions).toEqual([ToolPermissionDecision.ONCE, ToolPermissionDecision.DENY]);
	});
});

describe('the other signed-in cards are unchanged', () => {
	it('read, open and act keep their one Always allow button and have no menu', async () => {
		for (const kind of ['read', 'open', 'act'] as const) {
			const { view } = card({ host: 'bank.test', kind });

			await settle();

			expect(byId('signedin-always'), kind).not.toBeNull();
			expect(document.querySelector('[aria-label="More allow options"]'), kind).toBeNull();
			view.unmount();
		}
	});
});

describe('the confirmation on its own', () => {
	it('is not on screen until it is opened', async () => {
		render(SignedInCodeConfirm, { onCancel: () => {}, onConfirm: () => {}, open: false });
		await settle();

		expect(byId('signedin-code-confirm')).toBeNull();
	});
});


describe('the one switch on the card', () => {
	it('the menu starts with Always allow everything in the signed-in browser, and choosing it is one decision with no dialog', async () => {
		const { decisions } = card({ host: 'bank.test', kind: 'code' });

		await settle();
		await openMenu();

		const items = [...document.querySelectorAll('[role="menuitem"]')];

		expect(items[0]?.getAttribute('data-testid')).toBe('signedin-everything');
		expect(items[0]?.textContent).toContain('Always allow everything in the signed-in browser');

		byId('signedin-everything')?.click();
		await settle();

		expect(decisions).toEqual([ToolPermissionDecision.ALWAYS_EVERYTHING]);
		expect(byId('signedin-code-confirm')).toBeNull();
	});

	it('every kind of card says in one line why it asked', async () => {
		for (const [kind, text] of [['code', 'Running code is a separate permission from reading and acting.'], ['act', 'Acting as you is a separate permission'], ['read', 'Reading is a separate permission']] as const) {
			const { view } = card({ host: 'bank.test', kind });

			await settle();
			expect(view.container.querySelector('[data-testid="signedin-why"]')?.textContent, kind).toContain(text);
			view.unmount();
		}
	});
});
