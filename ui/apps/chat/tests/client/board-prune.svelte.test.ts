// The prune call in Board's onChange runs: a shape deleted on the open board leaves the model's record before any tool call looks at the board.
import '../../src/app.css';
import Board from '#lib/components/app/board/Board.svelte';
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { liveBoard } from '#lib/utils/board/board-live.ts';
import { ownedBy } from '#lib/utils/board/board-owned.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function until(check: () => boolean, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out');

		await new Promise((r) => setTimeout(r, 50));
	}
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe('the open board tells the record what was deleted', () => {
	it("a shape the person deletes is no longer the model's, without any tool call", async () => {
		const real = globalThis.fetch;

		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const url = input instanceof Request ? input.url : String(input);

			if (/\/api\/ui-token$/.test(url)) return Response.json({ token: 'test-token' });

			if (!/\/api\/chats\/[^/]+\/board$/.test(url)) return real(input, init);

			return init?.method === 'PUT'
				? Response.json({ ok: true })
				: Response.json({ exists: false });
		});

		const chat = `prune-${crypto.randomUUID()}`;

		render(Board, { chat });
		await until(() => byId('board')?.getAttribute('data-phase') === 'ready');

		const add = { operations: [{ id: 'mine', kind: 'box', op: 'add', x: 10, y: 10 }] };

		expect((await executeBoardTool('board_edit', JSON.stringify(add), chat)).isError).toBe(false);
		expect(ownedBy(chat).has('mine')).toBe(true);

		// the person deletes it on the board (the scene loses it), which is not a tool call
		const board = liveBoard(chat);
		const kept = JSON.parse(board?.elementsText() ?? '[]').map((e: { id: string }) =>
			e.id === 'mine' ? { ...e, isDeleted: true } : e
		);

		board?.replaceElements(JSON.stringify(kept));
		await until(() => !ownedBy(chat).has('mine'));
	});
});
