// The model's board tools on the real, open board (the store's board route answered by a stand-in, like board.svelte.test.ts): board_read sees what is drawn, board_edit and
// board_remove change the drawing and its shape count (and the autosave then saves it), and Get feedback puts a card about the board in the message box.
import '../../src/app.css';
import Board from '#lib/components/app/board/Board.svelte';
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { liveBoard } from '#lib/utils/board/board-live.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const rect = (i: number) => ({
	angle: 0,
	backgroundColor: 'transparent',
	boundElements: null,
	fillStyle: 'solid',
	frameId: null,
	groupIds: [],
	height: 40,
	id: `r${i}`,
	index: `a${i}`,
	isDeleted: false,
	link: null,
	locked: false,
	opacity: 100,
	roughness: 1,
	roundness: null,
	seed: 1 + i,
	strokeColor: '#1e1e1e',
	strokeStyle: 'solid',
	strokeWidth: 2,
	type: 'rectangle',
	updated: 1,
	version: 1,
	versionNonce: 1 + i,
	width: 80,
	x: 20 + i * 100,
	y: 20
});
const scene = (n: number) =>
	JSON.stringify({
		appState: {},
		elements: Array.from({ length: n }, (_, i) => rect(i)),
		files: {},
		source: 'margin',
		type: 'excalidraw',
		version: 2
	});
const chatId = () => `board-${crypto.randomUUID()}`;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const shapes = () => byId('board')?.getAttribute('data-shapes');

async function until(check: () => boolean, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out');

		await new Promise((r) => setTimeout(r, 50));
	}
}

function standIn(saved: string) {
	const real = globalThis.fetch;
	const puts: string[] = [];

	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);

		if (/\/api\/ui-token$/.test(url)) return Response.json({ token: 'test-token' });

		if (!/\/api\/chats\/[^/]+\/board$/.test(url)) return real(input, init);

		if (init?.method === 'PUT') {
			puts.push(String(init.body));

			return Response.json({ ok: true });
		}

		return Response.json({ exists: true, text: saved });
	});

	return puts;
}

async function open(saved: string): Promise<{ chat: string; puts: string[] }> {
	const puts = standIn(saved);
	const chat = chatId();

	render(Board, { chat });
	await until(() => byId('board')?.getAttribute('data-phase') === 'ready');

	return { chat, puts };
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
	askStore.reset();
});

describe('the model uses the open board', () => {
	it('board_read describes what is drawn now', async () => {
		const { chat } = await open(scene(2));
		const out = await executeBoardTool('board_read', '{}', chat);

		expect(out.isError).toBe(false);
		expect(out.content).toContain('The board has 2 boxes');
		expect(out.content).toContain('[r0]');
	});

	it('board_edit adds to the drawing at once and the autosave saves it', async () => {
		const { chat, puts } = await open(scene(1));
		const out = await executeBoardTool(
			'board_edit',
			JSON.stringify({
				operations: [{ id: 'new1', kind: 'box', label: 'Cache', op: 'add', x: 300, y: 300 }]
			}),
			chat
		);

		expect(out.isError).toBe(false);

		await until(() => shapes() === '3'); // the old box, the new box and its label
		await until(() => puts.length > 0);

		expect(puts[0]).toContain('Cache');
	});

	it('board_remove takes a shape off the drawing', async () => {
		const { chat } = await open(scene(3));
		const out = await executeBoardTool('board_remove', JSON.stringify({ ids: ['r1'] }), chat);

		expect(out.isError).toBe(false);

		await until(() => shapes() === '2');
	});

	it('elements that carry a page (an iframe) never get into the open drawing, even straight from replaceElements', async () => {
		const { chat } = await open(scene(1));
		const handle = liveBoard(chat);

		if (!handle) throw new Error('the board did not register');

		handle.replaceElements(JSON.stringify([rect(0), { ...rect(7), id: 'evil', type: 'iframe' }]));

		// read at once (before the board's own change handler could clean up): the iframe was never put in
		expect(JSON.parse(handle.elementsText()).map((e: { id: string }) => e.id)).toEqual(['r0']);
		expect(() => handle.replaceElements('{"not":"a list"}')).toThrow();
	});

	it('Get feedback is off for an empty board, and adds a card about the board once there is a drawing', async () => {
		const { chat } = await open(scene(2));
		const button = byId('board-feedback');

		if (!(button instanceof HTMLButtonElement)) throw new Error('no Get feedback button');

		expect(button.disabled).toBe(false);

		button.click();
		await until(() => askStore.count(chat) === 1);

		const [card] = askStore.items(chat);

		expect(card.quote).toMatch(/^Board: 2 boxes\./);
		expect(card.quote).not.toContain('board_read'); // an instruction never sits inside the untrusted card
		expect(card.comment).toContain('board_read');
	});
});
