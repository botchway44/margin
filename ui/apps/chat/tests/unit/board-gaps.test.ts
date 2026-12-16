// The three gaps found after the whiteboard tools: a removed id stays the model's, a timed-out write is reported as failed though it landed, board_show keeps pulling the view.
import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { setLiveBoard } from '#lib/utils/board/board-live.ts';
import { adoptOwned, ownedBy, pruneOwned } from '#lib/utils/board/board-owned.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
	text: null as string | null,
	/** 'ok' stores; 'late' stores and then reports a timeout; 'lost' reports a timeout and stores nothing; 'slow' reports a timeout now and stores 5 s later */
	write: 'ok' as 'late' | 'lost' | 'ok' | 'slow',
	/** the read that throws (1 = the first read), or 0 for none */
	failRead: 0,
	reads: 0
}));

vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async () => {
		store.reads++;

		if (store.reads === store.failRead) throw new Error('the store does not answer');

		return { setAside: false, text: store.text };
	},
	writeBoard: async (_chat: string, text: string) => {
		if (store.write === 'slow') setTimeout(() => (store.text = text), 5000);
		else if (store.write !== 'lost') store.text = text;

		if (store.write !== 'ok') throw new DOMException('timed out', 'TimeoutError');
	}
}));

const panel = vi.hoisted(() => ({ onOpen: () => undefined as void, opened: 0 }));

vi.mock('#lib/stores/side-panel.svelte.ts', () => ({
	sidePanel: {
		boardChat: 'c1',
		openBoard: () => {
			panel.opened++;
			panel.onOpen();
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
	store.failRead = 0;
	store.reads = 0;
	panel.opened = 0;
	panel.onOpen = () => undefined;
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

	it('an element that is deleted (isDeleted) or absent leaves the record; a grouped shape and a bound arrow stay', () => {
		const el = (id: string, more: object = {}) => ({
			id,
			isDeleted: false,
			type: 'rectangle',
			...more
		});

		adoptOwned('c9', ['gone', 'absent', 'grouped', 'arrow']);
		pruneOwned('c9', [
			el('gone', { isDeleted: true }),
			el('grouped', { groupIds: ['g1'] }),
			el('arrow', { endBinding: { elementId: 'grouped' }, type: 'arrow' })
		]);

		expect([...ownedBy('c9')].sort()).toEqual(['arrow', 'grouped']);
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

	it('a move that really failed is reported as failed (same length, same ids, different content)', async () => {
		vi.useFakeTimers();
		await run('board_edit', add);
		store.write = 'lost';

		const pending = run('board_edit', { operations: [{ id: 'cache', op: 'move', x: 5, y: 5 }] });

		await vi.advanceTimersByTimeAsync(2000);

		expect((await pending).isError).toBe(true);
	});

	it('a removal that really failed is reported as failed (a removal keeps the length)', async () => {
		vi.useFakeTimers();
		store.write = 'lost';

		const pending = run('board_remove', { ids: ['s1'] }, 'c1', { removeIds: ['s1'] });

		await vi.advanceTimersByTimeAsync(2000);

		const out = await pending;

		expect(out.isError).toBe(true);
		expect(out.content).toContain('timed out');
	});

	it('when the read-back itself fails, the ORIGINAL failure is what is reported', async () => {
		vi.useFakeTimers();
		store.write = 'late';
		store.failRead = 2; // read 1 is the tool's own load, read 2 is the read-back

		const pending = run('board_edit', add);

		await vi.advanceTimersByTimeAsync(2000);

		const out = await pending;

		expect(out.isError).toBe(true);
		expect(out.content).toContain('timed out');
		expect(out.content).not.toContain('store does not answer');
	});

	it('a write that lands only after the read-back is reported as failed (the stated limit)', async () => {
		vi.useFakeTimers();
		store.write = 'slow';

		const pending = run('board_edit', add);

		await vi.advanceTimersByTimeAsync(2000);

		expect((await pending).isError).toBe(true);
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
	/** the harness gives every tool call its OWN controller, linked to the run's: the run's signal is the only thing the calls share */
	const callOf = (chatController: AbortController, runKey: object) => {
		const perCall = new AbortController();

		chatController.signal.addEventListener('abort', () => perCall.abort());

		return executeBoardTool('board_show', '{}', 'c1', { run: runKey, signal: perCall.signal });
	};

	it('two calls with their own signals in one run open the tab once', async () => {
		const chat = new AbortController(); // the chat's one controller, kept between runs
		const run = {};

		panel.onOpen = () =>
			setLiveBoard('c1', { elementsText: () => '[]', replaceElements: () => undefined });

		await callOf(chat, run);
		expect(panel.opened).toBe(1);

		setLiveBoard('c1', null);

		const again = await callOf(chat, run);

		expect(again.isError).toBe(false);
		expect(again.content).toContain('did not switch your view');
		expect(panel.opened).toBe(1);

		// the next message: a new run in the same chat with the SAME controller shows it again
		await callOf(chat, {});
		expect(panel.opened).toBe(2);
	});

	it('a first call that did not open the board does not use up the run', async () => {
		const chat = new AbortController(); // the chat's one controller, kept between runs
		const run = {};

		vi.useFakeTimers();

		const first = callOf(chat, run); // no board registers: it gives up after the late wait

		await vi.advanceTimersByTimeAsync(3000);
		expect((await first).isError).toBe(true);
		expect(panel.opened).toBe(1);

		panel.onOpen = () =>
			setLiveBoard('c1', { elementsText: () => '[]', replaceElements: () => undefined });
		vi.useRealTimers();

		const second = await callOf(chat, run);

		expect(second.content).not.toContain('did not switch');
		expect(panel.opened).toBe(2);
	});
});
