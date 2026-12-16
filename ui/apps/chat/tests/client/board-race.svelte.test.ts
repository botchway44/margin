// The model's board tool and the board's own saving never write over each other: a call that arrives while the Board tab is closing waits for its last save and then reads it,
// and a call that arrives while the tab is still opening waits and then uses the open board (the store here is a stand-in that remembers what was saved).
import '../../src/app.css';
import Board from '#lib/components/app/board/Board.svelte';
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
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
const chatId = () => `race-${crypto.randomUUID()}`;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function until(check: () => boolean, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out');

		await new Promise((r) => setTimeout(r, 50));
	}
}

/** A store that remembers the file. `getDelay`: a read answers after this long, with the file as it was when it was asked. `putDelay`: a write lands after this long. */
function store(initial: string, delays: { getDelay?: number; putDelay?: number } = {}) {
	const real = globalThis.fetch;
	const state = { file: initial, puts: [] as string[] };

	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);

		if (/\/api\/ui-token$/.test(url)) return Response.json({ token: 'test-token' });

		if (!/\/api\/chats\/[^/]+\/board$/.test(url)) return real(input, init);

		if (init?.method === 'PUT') {
			await new Promise((r) => setTimeout(r, delays.putDelay ?? 0));
			state.file = String(init.body);
			state.puts.push(state.file);

			return Response.json({ ok: true });
		}

		const asked = state.file;

		await new Promise((r) => setTimeout(r, delays.getDelay ?? 0));

		return Response.json({ exists: true, text: asked });
	});

	return state;
}

/** the ids of the drawn elements in a saved file (the file also lists the model's ids in `modelIds`, so a plain text search would see them) */
const drawn = (file: string): string[] =>
	JSON.parse(file).elements.map((e: { id: string }) => e.id);
const add = (id: string) =>
	JSON.stringify({ operations: [{ id, kind: 'box', op: 'add', x: 400, y: 400 }] });

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe('the board and the model do not write over each other', () => {
	it('a call that arrives while the tab is closing waits for the last save, then adds to what was saved', async () => {
		const state = store(scene(1), { putDelay: 600 });
		const chat = chatId();
		const view = render(Board, { chat });

		await until(() => byId('board')?.getAttribute('data-phase') === 'ready');
		expect((await executeBoardTool('board_edit', add('first'), chat)).isError).toBe(false);
		await until(() => byId('board')?.getAttribute('data-shapes') === '2');

		// the tab closes with that change still waiting to be saved (the save takes 600 ms), and the model calls at once
		await view.unmount(); // the tab is gone (its save is on its way)

		const late = await executeBoardTool('board_edit', add('second'), chat);

		expect(late.isError).toBe(false);
		expect(drawn(state.file)).toContain('first'); // the person's side was saved first...
		expect(drawn(state.file)).toContain('second'); // ...and the call wrote on top of it, not over it
	});

	it('a call that arrives while the tab is still opening waits, then lands in the open drawing', async () => {
		const state = store(scene(1), { getDelay: 500 });
		const chat = chatId();

		render(Board, { chat });

		const early = await executeBoardTool('board_edit', add('early'), chat);

		expect(early.isError).toBe(false);
		await until(() => byId('board')?.getAttribute('data-phase') === 'ready');
		await until(() => byId('board')?.getAttribute('data-shapes') === '2'); // the board that opened shows it (a write to the file in the gap would be lost on the next autosave)
		await until(() => state.puts.some((p) => drawn(p).includes('early')));
	});
});
