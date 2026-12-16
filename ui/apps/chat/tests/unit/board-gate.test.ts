// The approval beyond a tool's own level: an edit of the person's own shapes asks like a removal, and a removal card covers what was on the board when it was shown.
import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import { gateBoardCall } from '#lib/services/board-gate.ts';
import { executeBoardTool, STOPPED } from '#lib/services/board-tools.service.ts';
import { setLiveBoard } from '#lib/utils/board/board-live.ts';
import { runExclusive } from '#lib/utils/board/board-queue.ts';
import type { CallDecision } from '#lib/utils/connector-permissions.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	failReads: 0,
	reads: 0,
	file: '' as string,
	removeLevel: 'ask' as 'allow' | 'ask' | 'blocked',
	writes: [] as string[]
}));

vi.mock('#lib/stores/connector-permissions.svelte.ts', () => ({
	connectorPermissions: { check: async () => state.removeLevel }
}));
vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async () => {
		state.reads++;

		if (state.failReads > 0) {
			state.failReads--;

			throw new Error('The store did not answer.');
		}

		return { setAside: false, text: state.file };
	},
	writeBoard: async (_chat: string, text: string) => {
		state.writes.push(text);
		state.file = text;
	}
}));

const run: CallDecision = { action: 'run' };
const edit = (...operations: object[]) => JSON.stringify({ operations });

let chat = '';
let n = 0;

beforeEach(() => {
	chat = `gate-${++n}`;
	state.file = flowchart;
	state.failReads = 0;
	state.reads = 0;
	state.removeLevel = 'ask';
	state.writes = [];
	setLiveBoard(chat, null);
});

describe('board_edit', () => {
	it('adding things, and changing what the model added, asks nothing', async () => {
		const gate = await gateBoardCall(
			'board_edit',
			edit({ id: 'a', kind: 'box', op: 'add' }),
			chat,
			run
		);

		expect(gate.call).toEqual(run);
		expect(gate.grant).toBeUndefined();
	});

	it("changing the person's own shapes asks at the level of board_remove, with a card that names them", async () => {
		const gate = await gateBoardCall(
			'board_edit',
			edit({ id: 's2', label: '', op: 'relabel' }),
			chat,
			run
		);

		expect(gate.call).toEqual({ action: 'ask' });
		expect(gate.question).toMatch(/^Change 1 of your shape on this chat's board.*"Step"/);
		expect(gate.grant?.editIds).toContain('s2t');
	});

	it("a board that cannot be looked at is never let through as 'touches nothing of the person's'", async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

		state.failReads = 2; // the look and its one more try both fail

		const gate = await gateBoardCall(
			'board_edit',
			edit({ id: 's2', label: '', op: 'relabel' }),
			chat,
			run
		);

		expect(gate.call.action).toBe('refuse');
		expect(gate.call).not.toEqual(run);
		expect(gate.grant).toBeUndefined();
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});

	it('a first look that fails is made once more, and then the card shows', async () => {
		state.failReads = 1;

		const gate = await gateBoardCall(
			'board_edit',
			edit({ id: 's2', label: '', op: 'relabel' }),
			chat,
			run
		);

		expect(gate.call).toEqual({ action: 'ask' });
		expect(gate.grant?.editIds).toContain('s2t');
	});

	it('a call that is stopped is refused with the stopped line, makes no warning and never reads the board', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const stop = new AbortController();

		stop.abort();

		const gate = await gateBoardCall(
			'board_edit',
			edit({ id: 's2', label: '', op: 'relabel' }),
			chat,
			run,
			stop.signal
		);

		expect(gate.call).toEqual({ action: 'refuse', message: STOPPED });
		expect(warn).not.toHaveBeenCalled();
		expect(state.reads).toBe(0);
		warn.mockRestore();
	});

	it('a damaged board file is refused with its own reason, at once (no retry, no "try again")', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

		state.file = '{not json';

		const gate = await gateBoardCall(
			'board_edit',
			edit({ id: 's2', label: '', op: 'relabel' }),
			chat,
			run
		);

		expect(gate.call.action).toBe('refuse');
		expect(gate.call.action === 'refuse' && gate.call.message).toMatch(/not valid JSON/);
		expect(gate.call.action === 'refuse' && gate.call.message).not.toMatch(/try the same call/i);
		expect(state.reads).toBe(1);
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	it('Blocked for board_remove refuses it, and Always allow for it lets it run', async () => {
		state.removeLevel = 'blocked';

		const blocked = await gateBoardCall(
			'board_edit',
			edit({ id: 's2', op: 'move', x: 1, y: 1 }),
			chat,
			run
		);

		expect(blocked.call.action).toBe('refuse');

		state.removeLevel = 'allow';

		expect(
			(await gateBoardCall('board_edit', edit({ id: 's2', op: 'move', x: 1, y: 1 }), chat, run))
				.call
		).toEqual(run);
	});

	it('a board_edit that is itself blocked stays refused, and one that already asks keeps asking', async () => {
		const refuse: CallDecision = { action: 'refuse', message: 'blocked' };

		expect(
			(await gateBoardCall('board_edit', edit({ id: 's2', op: 'move', x: 1, y: 1 }), chat, refuse))
				.call
		).toEqual(refuse);
		expect(
			(
				await gateBoardCall('board_edit', edit({ id: 'a', kind: 'box', op: 'add' }), chat, {
					action: 'ask'
				})
			).call
		).toEqual({ action: 'ask' });
	});
});

describe('board_show', () => {
	it('a Blocked board_show is refused by the tool decision, and an allowed one runs with no card', async () => {
		const refuse: CallDecision = { action: 'refuse', message: 'blocked' };

		expect((await gateBoardCall('board_show', '{}', chat, refuse)).call).toEqual(refuse);
		expect((await gateBoardCall('board_show', '{}', chat, run)).call).toEqual(run);
	});
});

describe('board_hide', () => {
	it('a Blocked board_hide is refused by the tool decision, and an allowed one runs with no card', async () => {
		const refuse: CallDecision = { action: 'refuse', message: 'blocked' };

		expect((await gateBoardCall('board_hide', '{}', chat, refuse)).call).toEqual(refuse);
		expect((await gateBoardCall('board_hide', '{}', chat, run)).call).toEqual(run);
	});
});

describe('board_remove', () => {
	it('clear becomes the list of what is on the board when the card is shown', async () => {
		const gate = await gateBoardCall('board_remove', JSON.stringify({ clear: true }), chat, {
			action: 'ask'
		});

		expect(gate.question).toMatch(/^Clear the whole board \(5 shapes\)\?$/);
		expect(gate.grant?.removeIds).toEqual(['s1', 's2', 's3', 'ar1', 'ar2']);
	});

	it('the shapes drawn after the card was shown are not removed by the approved call', async () => {
		const gate = await gateBoardCall('board_remove', JSON.stringify({ clear: true }), chat, {
			action: 'ask'
		});
		const parsed = JSON.parse(state.file);

		parsed.elements.push({ height: 10, id: 'late', type: 'rectangle', width: 10, x: 0, y: 0 });
		state.file = JSON.stringify(parsed);

		const out = await executeBoardTool('board_remove', JSON.stringify({ clear: true }), chat, {
			grant: gate.grant
		});

		expect(out.isError).toBe(false);

		const after: { elements: { id: string; isDeleted?: boolean }[] } = JSON.parse(state.file);

		expect(after.elements.find((e) => e.id === 'late')?.isDeleted).toBeFalsy();
		expect(after.elements.find((e) => e.id === 's1')?.isDeleted).toBe(true);
	});
});

describe('board_remove when the board cannot be read', () => {
	const ask: CallDecision = { action: 'ask' };
	const clear = JSON.stringify({ clear: true });

	it('clear is refused after two failed reads: never a card without the frozen ids', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

		state.failReads = 2;

		const gate = await gateBoardCall('board_remove', clear, chat, ask);

		expect(gate.call.action).toBe('refuse');
		expect(gate.grant).toBeUndefined();
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});

	it('a first failed read is made once more, and the card then freezes the ids', async () => {
		state.failReads = 1;

		const gate = await gateBoardCall('board_remove', clear, chat, ask);

		expect(gate.call).toEqual(ask);
		expect(gate.grant?.removeIds).toEqual(['s1', 's2', 's3', 'ar1', 'ar2']);
	});

	it('a stop is refused with the stopped line, with no warning and no read', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const stop = new AbortController();

		stop.abort();

		const gate = await gateBoardCall('board_remove', clear, chat, ask, stop.signal);

		expect(gate.call).toEqual({ action: 'refuse', message: STOPPED });
		expect(warn).not.toHaveBeenCalled();
		expect(state.reads).toBe(0);
		warn.mockRestore();
	});
});

describe('one line per chat', () => {
	it('runs tasks of a chat one after the other, and a failing one does not stop the rest', async () => {
		const order: string[] = [];
		const first = runExclusive('q', async () => {
			await new Promise((r) => setTimeout(r, 20));
			order.push('first');

			throw new Error('x');
		});
		const second = runExclusive('q', async () => {
			order.push('second');
		});

		await expect(first).rejects.toThrow('x');
		await second;
		expect(order).toEqual(['first', 'second']);
	});

	it('a call that arrives while the saved file is being written waits and then reads what was written', async () => {
		const a = executeBoardTool(
			'board_edit',
			edit({ id: 'one', kind: 'box', op: 'add', x: 0, y: 900 }),
			chat
		);
		const b = executeBoardTool(
			'board_edit',
			edit({ id: 'two', kind: 'box', op: 'add', x: 0, y: 1200 }),
			chat
		);

		await Promise.all([a, b]);

		const ids: string[] = JSON.parse(state.file).elements.map((e: { id: string }) => e.id);

		expect(ids).toContain('one');
		expect(ids).toContain('two'); // the second read the first's file: nothing was lost
	});
});
