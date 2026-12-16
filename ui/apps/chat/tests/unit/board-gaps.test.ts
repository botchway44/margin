// The three gaps found after the whiteboard tools: a removed id stays the model's, a timed-out write is reported as failed though it landed, board_show keeps pulling the view.
import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { setLiveBoard } from '#lib/utils/board/board-live.ts';
import { ownedBy, pruneOwnedText } from '#lib/utils/board/board-owned.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
	text: null as string | null,
	/** 'ok' stores; 'late' stores and then reports a timeout; 'lost' reports a timeout and stores nothing */
	write: 'ok' as 'late' | 'lost' | 'ok'
}));

vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async () => ({ setAside: false, text: store.text }),
	writeBoard: async (_chat: string, text: string) => {
		if (store.write !== 'lost') store.text = text;

		if (store.write !== 'ok') throw new DOMException('timed out', 'TimeoutError');
	}
}));

const panel = vi.hoisted(() => ({ opened: 0 }));

vi.mock('#lib/stores/side-panel.svelte.ts', () => ({
	sidePanel: {
		boardChat: 'c1',
		openBoard: () => {
			panel.opened++;
		}
	}
}));
vi.mock('#lib/stores/device.svelte.ts', () => ({ deviceStore: { isMobile: false } }));

const run = async (
	name: string,
	args: object,
	chat = 'c1',
	grant = undefined as object | undefined
) => executeBoardTool(name, JSON.stringify(args), chat, grant ? { grant } : {});
const add = { operations: [{ id: 'cache', kind: 'box', label: 'Cache', op: 'add', x: 900, y: 0 }] };

beforeEach(() => {
	store.text = flowchart;
	store.write = 'ok';
	panel.opened = 0;
	setLiveBoard('c1', null);
});

afterEach(() => {
	vi.useRealTimers();
});

describe("gap 1: a removed id is not the model's any more", () => {
	it('an imported drawing that reuses the removed id needs approval to move', async () => {
		await run('board_edit', add);
		expect(ownedBy('c1').has('cache')).toBe(true);

		const out = await run('board_remove', { ids: ['cache'] }, 'c1', { removeIds: ['cache'] });
		expect(out.isError).toBe(false);
		expect(ownedBy('c1').has('cache')).toBe(false);

		// the person imports a drawing (no record in it) that holds an element with the same id
		const file = JSON.parse(flowchart);
		file.elements.push({ ...file.elements[0], id: 'cache', x: 5, y: 5 });
		store.text = JSON.stringify(file);

		const move = await run('board_edit', {
			operations: [{ id: 'cache', op: 'move', x: 50, y: 50 }]
		});

		expect(move.isError).toBe(true);
		expect(move.content).toContain('needs their approval');
	});

	it('an element deleted on the open board leaves the record', async () => {
		await run('board_edit', add);
		expect(ownedBy('c1').has('cache')).toBe(true);

		pruneOwnedText('c1', JSON.stringify(JSON.parse(flowchart).elements));

		expect(ownedBy('c1').has('cache')).toBe(false);
	});
});

describe('gap 2: a write that timed out is checked before it is called a failure', () => {
	it('lands late: reported as done, once, so a retry has no reason to add a second box', async () => {
		vi.useFakeTimers();
		store.write = 'late';

		const pending = run('board_edit', add);

		await vi.advanceTimersByTimeAsync(2000);

		const out = await pending;

		expect(out.isError).toBe(false);
		expect(out.content).toContain('did land');
		expect(out.content).toContain('1 of 1 changes made');
		expect(store.text).toContain('"cache"');
	});

	it('really failed: the failure is reported plainly and the file is unchanged', async () => {
		vi.useFakeTimers();
		store.write = 'lost';

		const pending = run('board_edit', add);

		await vi.advanceTimersByTimeAsync(2000);

		const out = await pending;

		expect(out.isError).toBe(true);
		expect(out.content).toContain('timed out');
		expect(store.text).toBe(flowchart);
	});

	it('a removal that landed late is reported as done', async () => {
		vi.useFakeTimers();
		store.write = 'late';

		const pending = run('board_remove', { ids: ['s1'] }, 'c1', { removeIds: ['s1'] });

		await vi.advanceTimersByTimeAsync(2000);

		const out = await pending;

		expect(out.isError).toBe(false);
		expect(out.content).toContain('did land');
	});
});

describe('gap 3: board_show selects the tab once per assistant run', () => {
	it('the second call in one run does not switch the view', async () => {
		const signal = new AbortController().signal;
		const show = () => executeBoardTool('board_show', '{}', 'c1', { signal });

		await show();
		expect(panel.opened).toBe(1);

		const again = await show();

		expect(again).toEqual({
			content: 'The board is open; I did not switch your view.',
			isError: false
		});
		expect(panel.opened).toBe(1);

		await executeBoardTool('board_show', '{}', 'c1', { signal: new AbortController().signal });
		expect(panel.opened).toBe(2); // a new run may show it again
	});
});
