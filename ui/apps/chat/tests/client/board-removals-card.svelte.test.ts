// The whiteboard removal card in "Needs approval": Allow once, Allow removals in this chat, Reject; the status row's Ask again; and the watch that ends the grant on a chat switch.
import BoardStatus from '#lib/components/app/board/BoardStatus.svelte';
import ChatMessageActionCardPermissionRequest from '#lib/components/app/chat/ChatMessages/ChatMessageActions/ChatMessageActionCard/ChatMessageActionCardPermissionRequest.svelte';
import { ToolPermissionDecision } from '#lib/enums/index.ts';
import { boardRemovals } from '#lib/stores/board-removals.svelte.ts';
import { flushSync, tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = async () => {
	await tick();
	await new Promise((r) => setTimeout(r, 60));
};

function card(offersRemovals: boolean) {
	const decisions: ToolPermissionDecision[] = [];

	render(ChatMessageActionCardPermissionRequest, {
		managed: true,
		offersRemovals,
		onDecision: (d: ToolPermissionDecision) => decisions.push(d),
		question: "Remove 4 shapes from this chat's board: 4 arrows?",
		serverLabel: '',
		toolName: 'board_remove'
	});

	return decisions;
}

describe('the removal card', () => {
	it('shows three buttons and says what the third covers, plus the Connectors line', async () => {
		card(true);
		await settle();

		expect(byId('permission-allow-once')?.textContent).toContain('Allow once');
		expect(byId('permission-allow-removals-chat')?.textContent).toContain('Allow removals in this chat');
		expect(byId('permission-deny')?.textContent).toContain('Reject');
		expect(byId('removals-note')?.textContent).toContain('removing shapes and changing your own shapes on this board, in this chat only');
		expect(byId('removals-note')?.textContent).toContain('what is on the board at that moment');
		expect(byId('managed-note')?.textContent).toContain('Needs approval');
	});

	it('clicking the third button answers the card with the chat decision', async () => {
		const decisions = card(true);

		await settle();
		byId('permission-allow-removals-chat')?.click();
		await settle();

		expect(decisions).toEqual([ToolPermissionDecision.ALLOW_REMOVALS_CHAT]);
	});

	it('has no third button when the card does not offer it', async () => {
		card(false);
		await settle();

		expect(byId('permission-allow-removals-chat')).toBeNull();
		expect(byId('removals-note')).toBeNull();
		expect(byId('permission-allow-once')).not.toBeNull();
	});
});

describe('the Board tab status row', () => {
	it('shows the line and Ask again while the grant is on, and nothing when it is off', async () => {
		let asked = 0;
		const view = render(BoardStatus, { count: 0, editing: false, onask: () => {}, onaskagain: () => asked++, onretry: () => {}, ready: true, removalsOn: true, saveFailed: false, shapes: 3, status: 'Saved' });

		await settle();
		expect(byId('board-removals-on')?.textContent).toContain('Removals allowed in this chat');
		byId('board-removals-ask-again')?.click();
		expect(asked).toBe(1);
		view.unmount();

		render(BoardStatus, { count: 0, editing: false, onask: () => {}, onretry: () => {}, ready: true, removalsOn: false, saveFailed: false, shapes: 3, status: 'Saved' });
		await settle();
		expect(byId('board-removals-on')).toBeNull();
	});
});

describe('the chat switch', () => {
	it('ends the grant when the chat on screen changes, and keeps it while the same chat stays', () => {
		let active: string | null = 'chat-a';
		let version = $state(0);
		const stop = boardRemovals.watch(() => {
			void version;

			return active;
		});

		flushSync();
		boardRemovals.allow('chat-a');
		active = 'chat-a';
		version++;
		flushSync();
		expect(boardRemovals.allowed('chat-a')).toBe(true);

		active = 'chat-b';
		version++;
		flushSync();
		expect(boardRemovals.allowed('chat-a')).toBe(false);

		boardRemovals.allow('chat-b');
		active = null; // a new chat
		version++;
		flushSync();
		expect(boardRemovals.allowed('chat-b')).toBe(false);
		stop();
	});
});
