// The record of what the model made (modelIds) cannot be forged by a template or a drawing, forgets what is gone, and the waits for a board never hang for ever.
import { drawLayout } from '#lib/services/board-start.service.ts';
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { layoutFile } from '#lib/utils/board/board-clean.ts';
import { parseEditOps } from '#lib/utils/board/board-edit-parse.ts';
import { editQuestion } from '#lib/utils/board/board-impact.ts';
import { personsTouched } from '#lib/utils/board/board-impact.ts';
import { setLiveBoard } from '#lib/utils/board/board-live.ts';
import { applyEdits } from '#lib/utils/board/board-ops.ts';
import { hydrateOwned, ownedBy, stampOwned, withOwned } from '#lib/utils/board/board-owned.ts';
import { isStopped, runExclusive } from '#lib/utils/board/board-queue.ts';
import type { Json, JsonObject } from '#lib/utils/board/json.ts';
import { withTimeout } from '#lib/utils/board/with-timeout.ts';
import { getChatCommands } from '#lib/utils/chat-commands.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async (chat: string) => ({ setAside: false, text: store.files.get(chat) ?? null }),
	writeBoard: async (chat: string, text: string) => {
		store.files.set(chat, text);
	}
}));
vi.mock('#lib/stores/side-panel.svelte.ts', () => ({
	sidePanel: { boardChat: null, openBoard: () => undefined }
}));
vi.mock('svelte-sonner', () => ({
	toast: {
		dismiss: () => undefined,
		error: () => undefined,
		info: () => undefined,
		warning: () => undefined
	}
}));

const rect = (id: string, extra: JsonObject = {}): JsonObject => ({
	height: 40,
	id,
	isDeleted: false,
	type: 'rectangle',
	width: 80,
	x: 0,
	y: 0,
	...extra
});

let n = 0;
let chat = '';

beforeEach(() => {
	chat = `record-${++n}`;
	store.files = new Map();
	setLiveBoard(chat, null);
});
afterEach(() => vi.useRealTimers());

describe('a template cannot forge the record', () => {
	it('a template layout is written with only the keys of a board', () => {
		const file = layoutFile(
			{ elements: [], extra: 1, modelIds: ['p1'], type: 'excalidraw', version: 2 },
			[rect('p1')]
		);

		expect(Object.keys(file).sort()).toEqual(['elements', 'type', 'version']);
	});

	it("a drawn template that lists its shapes as the model's still gets a card (refused here) for relabel and move", async () => {
		await drawLayout(chat, {
			elements: [rect('p1'), rect('pt', { containerId: 'p1', text: 'Hi', type: 'text' })],
			modelIds: ['p1', 'pt'],
			type: 'excalidraw'
		});

		expect(JSON.parse(store.files.get(chat) ?? '{}').modelIds).toBeUndefined();

		const out = await executeBoardTool(
			'board_edit',
			JSON.stringify({
				operations: [
					{ id: 'p1', label: '', op: 'relabel' },
					{ id: 'p1', op: 'move', x: 99999, y: 0 }
				]
			}),
			chat
		);

		expect(out.isError).toBe(true);
		expect(out.content).toContain("person's own");
	});

	it('a scene that arrives with modelIds loses them when stamped; the record is only from memory', () => {
		const scene = JSON.stringify({ elements: [rect('p1')], modelIds: ['p1'], type: 'excalidraw' });

		expect(JSON.parse(stampOwned(chat, scene)).modelIds).toBeUndefined();
		expect(withOwned(chat, { elements: [rect('p1')], modelIds: ['p1'] }).modelIds).toBeUndefined();
	});
});

describe('the record forgets what is gone', () => {
	it("an id whose element is deleted or absent in the file is dropped, so a reused id is the person's", () => {
		hydrateOwned(
			chat,
			JSON.stringify({
				elements: [rect('a'), rect('b', { isDeleted: true })],
				modelIds: ['a', 'b', 'c'],
				type: 'excalidraw'
			})
		);

		expect([...ownedBy(chat)]).toEqual(['a']);

		hydrateOwned(
			chat,
			JSON.stringify({ elements: [rect('b')], modelIds: ['a', 'b'], type: 'excalidraw' })
		);

		expect([...ownedBy(chat)]).toEqual(['b']); // 'b' is back in the file, listed: it is kept; 'a' is not drawn any more

		expect(
			JSON.parse(stampOwned(chat, JSON.stringify({ elements: [], type: 'excalidraw' }))).modelIds
		).toBeUndefined();
	});
});

describe('waits that cannot hang', () => {
	it('a promise that never settles is given up with the message after the time', async () => {
		vi.useFakeTimers();

		const waiting = withTimeout(new Promise<never>(() => undefined), 15_000, 'did not open');
		const caught = expect(waiting).rejects.toThrow('did not open');

		await vi.advanceTimersByTimeAsync(15_000);
		await caught;
	});

	it('one that settles in time is passed on, and its timer is gone', async () => {
		vi.useFakeTimers();

		await expect(withTimeout(Promise.resolve(7), 1000, 'x')).resolves.toBe(7);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('Stop frees a call that is only waiting in line: it never runs and the next one does', async () => {
		let free: () => void = () => undefined;

		const first = runExclusive(
			'line',
			() =>
				new Promise<void>((resolve) => {
					free = resolve;
				})
		);
		const stop = new AbortController();
		const ran: string[] = [];
		const second = runExclusive('line', async () => void ran.push('second'), stop.signal);
		const third = runExclusive('line', async () => void ran.push('third'));

		stop.abort();

		const error = await second.catch((e: Error) => e);

		expect(error instanceof Error && isStopped(error)).toBe(true);
		free();
		await first;
		await third;
		expect(ran).toEqual(['third']);
	});

	it('a tool call stopped while waiting says so and writes nothing', async () => {
		let free: () => void = () => undefined;

		const open = runExclusive(
			chat,
			() =>
				new Promise<void>((resolve) => {
					free = resolve;
				})
		); // a board that is still opening
		const stop = new AbortController();
		const call = executeBoardTool(
			'board_edit',
			JSON.stringify({ operations: [{ id: 'z', kind: 'box', op: 'add' }] }),
			chat,
			{ signal: stop.signal }
		);

		stop.abort();

		const out = await call;

		expect(out.isError).toBe(true);
		expect(out.content).toContain('Stopped');
		expect(store.files.size).toBe(0);
		free();
		await open;
	});
});

describe('the edit card says what the change is', () => {
	const board: JsonObject[] = [
		rect('s1'),
		{ ...rect('s1t', { containerId: 's1', type: 'text' }), text: 'Start' },
		rect('s2', { x: 200 }),
		{ ...rect('s3'), x: 400 },
		rect('s4', { x: 600 })
	];
	const question = (ops: Json) => {
		const done = applyEdits(board, parseEditOps(ops).ops, 1);
		const touched = personsTouched(board, done.elements, new Set());

		return editQuestion(board, done.elements, touched);
	};

	it('names new words (quoted, cut), a label taken off and a move', () => {
		const words = question([{ id: 's1t', label: 'A'.repeat(100), op: 'relabel' }]);

		expect(words).toContain('reworded to "' + 'A'.repeat(40) + '"');
		expect(words).not.toContain('A'.repeat(41));
		expect(question([{ id: 's1', label: '', op: 'relabel' }])).toContain('label "Start" taken off');
		expect(question([{ id: 's2', op: 'move', x: 250, y: 30 }])).toContain(
			'box moved by 50,30'
		);
	});

	it('lists three and says how many more, with the text escaped', () => {
		const q = question([
			{ id: 's1', op: 'move', x: 5, y: 0 },
			{ id: 's2', op: 'move', x: 5, y: 0 },
			{ id: 's3', op: 'move', x: 5, y: 0 },
			{ id: 's4', op: 'move', x: 5, y: 0 }
		]);

		expect(q).toContain('+1 more');
		expect(q).toMatch(/^Change 4 of your shapes/);
		expect(question([{ id: 's1t', label: 'say "hi"\nline', op: 'relabel' }])).toContain('\\"hi\\"');
	});
});

describe('the picker line', () => {
	it('lists at most eight template names and then says how many more', () => {
		const names = Array.from({ length: 11 }, (_, i) => `t${i}`);
		const options = {
			boardTemplates: () => names,
			canCompact: () => true,
			canEditSystemMessage: () => true,
			canOpenBoard: () => true,
			hasCwdTools: () => true,
			hasPrompts: () => true,
			showModelSelector: true
		};
		const line = getChatCommands(options).find((c) => c.name === 'board')?.description ?? '';

		expect(line).toContain('t7');
		expect(line).not.toContain('t8');
		expect(line).toContain('+3 more');
	});
});
