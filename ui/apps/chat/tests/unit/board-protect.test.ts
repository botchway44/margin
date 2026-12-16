// The person's own drawing is theirs: the model changes only what it added itself, and a change to anything else needs the approval of a board_remove.
// These run the tool the way the app does, with a stand-in for the store that keeps the saved file between calls.
import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { cleanElements } from '#lib/utils/board/board-clean.ts';
import { parseEditOps } from '#lib/utils/board/board-edit-parse.ts';
import { parseBoard } from '#lib/utils/board/board-file.ts';
import { personsTouched } from '#lib/utils/board/board-impact.ts';
import { setLiveBoard } from '#lib/utils/board/board-live.ts';
import { applyEdits } from '#lib/utils/board/board-ops.ts';
import { ownedBy } from '#lib/utils/board/board-owned.ts';
import { isObject, type JsonObject, parseJson } from '#lib/utils/board/json.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ files: new Map<string, string>(), writes: [] as string[] }));

vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async (chat: string) => ({ setAside: false, text: store.files.get(chat) ?? null }),
	writeBoard: async (chat: string, text: string) => {
		store.writes.push(text);
		store.files.set(chat, text);
	}
}));

let n = 0;
let chat = '';

const run = (name: string, args: object, c = chat, extra = {}) =>
	executeBoardTool(name, JSON.stringify(args), c, extra);
const saved = (c = chat): JsonObject[] => {
	const file = parseJson(store.files.get(c) ?? '{}');
	const list = isObject(file) ? file.elements : undefined;

	return Array.isArray(list) ? list.filter(isObject) : [];
};
const byId = (id: string, c = chat) => saved(c).find((e) => e.id === id);

beforeEach(() => {
	chat = `protect-${++n}`;
	store.files = new Map([[chat, flowchart]]);
	store.writes = [];
	setLiveBoard(chat, null);
});

describe('the board is closed: the model cannot get around the approval', () => {
	it('relabelling every shape to nothing is refused and writes nothing', async () => {
		const ids = ['s1', 's2', 's3'];
		const out = await run('board_edit', {
			operations: ids.map((id) => ({ id, label: '', op: 'relabel' }))
		});

		expect(out.isError).toBe(true);
		expect(out.content).toContain("person's own");
		expect(store.writes).toHaveLength(0);
	});

	it('moving a shape of the person is refused, even far away', async () => {
		const out = await run('board_edit', {
			operations: [{ id: 's2', op: 'move', x: 100000, y: 100000 }]
		});

		expect(out.isError).toBe(true);
		expect(store.writes).toHaveLength(0);
	});

	it('rewording a free text of the person is refused', async () => {
		store.files.set(
			chat,
			JSON.stringify({
				elements: [{ id: 'free', text: 'my words', type: 'text', x: 0, y: 0 }],
				type: 'excalidraw'
			})
		);

		expect(
			(await run('board_edit', { operations: [{ id: 'free', label: 'x', op: 'relabel' }] })).isError
		).toBe(true);
		expect(store.writes).toHaveLength(0);
	});

	it('the same calls run once an approval card named the shapes, and only for those ids', async () => {
		const wipe = { operations: ['s1', 's2'].map((id) => ({ id, label: '', op: 'relabel' })) };
		const half = await run('board_edit', wipe, chat, { grant: { editIds: ['s1t'] } });

		expect(half.isError).toBe(true); // the card covered one label, the call changes two

		const ok = await run('board_edit', wipe, chat, { grant: { editIds: ['s1t', 's2t'] } });

		expect(ok.isError).toBe(false);
		expect(byId('s1t')?.isDeleted).toBe(true);
	});

	it('what the model added itself it may move and reword with no card, after the app restarted too', async () => {
		const add = await run('board_edit', {
			operations: [{ id: 'mine', kind: 'box', label: 'Cache', op: 'add', x: 0, y: 900 }]
		});

		expect(add.isError).toBe(false);
		expect(ownedBy(chat).has('mine')).toBe(true);
		expect(parseJson(store.files.get(chat) ?? '{}')).toMatchObject({
			modelIds: expect.arrayContaining(['mine'])
		});

		const next = await run('board_edit', {
			operations: [
				{ id: 'mine', op: 'move', x: 50, y: 900 },
				{ id: 'mine', label: 'Cache 2', op: 'relabel' }
			]
		});

		expect(next.isError).toBe(false);
		expect(byId('mine')).toMatchObject({ x: 50 });
	});

	it("a drawing that claims to be the model's is still the person's", async () => {
		const forged = parseBoard(flowchart);

		if (!forged.ok) throw new Error('fixture');

		const list = forged.elements.map((e) =>
			e.id === 's2' ? { ...e, customData: { by: 'model' } } : e
		);

		store.files.set(chat, JSON.stringify({ elements: list, type: 'excalidraw' }));

		expect(
			(await run('board_edit', { operations: [{ id: 's2', op: 'move', x: 1, y: 1 }] })).isError
		).toBe(true);
	});

	it('a modelIds list in a file only counts for ids that are safe, and board_read marks only recorded ones', async () => {
		store.files.set(
			chat,
			JSON.stringify({
				elements: [
					{
						customData: { by: 'model' },
						height: 10,
						id: 'x1',
						type: 'rectangle',
						width: 10,
						x: 0,
						y: 0
					}
				],
				type: 'excalidraw'
			})
		);

		const read = await run('board_read', {});

		expect(read.content).not.toContain('(added by you)');
	});

	it('an edit that only adds, or adds an arrow to a shape of the person, needs no card', async () => {
		const out = await run('board_edit', {
			operations: [
				{ id: 'n', kind: 'box', label: 'New', op: 'add', x: 500, y: 0 },
				{ from: 's3', id: 'link', kind: 'arrow', op: 'add', to: 'n' },
				{ op: 'note', target: 's2', text: 'Check this' }
			]
		});

		expect(out.isError).toBe(false);
		expect(byId('s2')?.isDeleted).toBe(false);
	});

	it("rewording what the model added keeps the text's style", async () => {
		await run('board_edit', {
			operations: [{ id: 'free', kind: 'text', label: 'old', op: 'add', x: 0, y: 700 }]
		});

		const before = byId('free');

		await run('board_edit', { operations: [{ id: 'free', label: 'new words', op: 'relabel' }] });

		expect(byId('free')).toMatchObject({
			fontSize: before?.fontSize,
			strokeStyle: before?.strokeStyle,
			text: 'new words'
		});
	});

	it('relabelling a label text changes its words and never nests a label in a label', async () => {
		const out = await run(
			'board_edit',
			{ operations: [{ id: 's2t', label: 'Do it', op: 'relabel' }] },
			chat,
			{ grant: { editIds: ['s2t'] } }
		);

		expect(out.isError).toBe(false);
		expect(saved().filter((e) => e.type === 'text' && e.containerId === 's2t')).toHaveLength(0);
		expect(byId('s2t')).toMatchObject({ containerId: 's2', text: 'Do it' });
	});
});

describe('the pure check', () => {
	it('lists the shapes of the person that an edit changes, and not the ones it adds beside', () => {
		const parsed = parseBoard(flowchart);

		if (!parsed.ok) throw new Error('fixture');

		const { ops } = parseEditOps([
			{ id: 's1', op: 'move', x: 9, y: 9 },
			{ id: 'z', kind: 'box', op: 'add' }
		]);
		const done = applyEdits(parsed.elements, ops, 1);

		expect(personsTouched(parsed.elements, done.elements, new Set())).toContain('s1');
		expect(personsTouched(parsed.elements, done.elements, new Set(['s1']))).not.toContain('s1');
	});
});

describe('the Stop button and what is saved', () => {
	it('a call stopped before it writes does not write', async () => {
		const stop = new AbortController();

		stop.abort();

		const out = await run(
			'board_edit',
			{ operations: [{ id: 'n', kind: 'box', op: 'add' }] },
			chat,
			{ signal: stop.signal }
		);

		expect(out.isError).toBe(true);
		expect(store.writes).toHaveLength(0);
	});

	it('what the model writes to the saved file never carries an iframe, an embed, a link or generation data', () => {
		const out = cleanElements([
			{ id: 'a', link: 'https://x.test', type: 'rectangle' },
			{ id: 'b', type: 'iframe' },
			{ id: 'c', type: 'embeddable' },
			{
				customData: { generationData: { html: '<b>' }, keep: 1 },
				id: 'd',
				link: null,
				type: 'rectangle'
			}
		]);

		expect(out.map((e) => e.id)).toEqual(['a', 'd']);
		expect(out[0].link).toBeNull();
		expect(out[1].customData).toEqual({ keep: 1 });
	});

	it('a saved file that already holds an iframe comes out of the next write without it', async () => {
		const parsed = parseBoard(flowchart);

		if (!parsed.ok) throw new Error('fixture');

		store.files.set(
			chat,
			JSON.stringify({
				elements: [...parsed.elements, { id: 'bad', type: 'iframe' }],
				type: 'excalidraw'
			})
		);
		await run('board_edit', { operations: [{ id: 'n', kind: 'box', op: 'add' }] });

		expect(byId('bad')).toBeUndefined();
	});
});

describe('the cap of 5000 elements', () => {
	const many = (live: number, deleted: number): string =>
		JSON.stringify({
			elements: [
				...Array.from({ length: live }, (_, i) => ({
					height: 10,
					id: `l${i}`,
					type: 'rectangle',
					width: 10,
					x: i,
					y: 0
				})),
				...Array.from({ length: deleted }, (_, i) => ({
					height: 10,
					id: `d${i}`,
					isDeleted: true,
					type: 'rectangle',
					width: 10,
					x: i,
					y: 0
				}))
			],
			type: 'excalidraw'
		});

	it('refuses a label or a note that would not fit, instead of saving a board that can never open again', async () => {
		store.files.set(chat, many(4999, 0));

		expect(
			(await run('board_edit', { operations: [{ id: 'l1', kind: 'box', label: 'x', op: 'add' }] }))
				.isError
		).toBe(true);

		store.files.set(chat, many(4999, 0));

		const note = await run('board_edit', {
			operations: [{ op: 'note', target: 'l1', text: 'hi' }]
		});

		expect(note.isError).toBe(true);
		expect(store.writes).toHaveLength(0);

		store.files.set(chat, many(5000, 0));

		const label = await run(
			'board_edit',
			{ operations: [{ id: 'l1', label: 'x', op: 'relabel' }] },
			chat,
			{ grant: { editIds: ['l1'] } }
		);

		expect(label.isError).toBe(true);
	});

	it('deleted elements do not count, and a board over the cap because of them still opens', async () => {
		store.files.set(chat, many(10, 5200));

		expect((await run('board_read', {})).isError).toBe(false);

		const out = await run('board_edit', { operations: [{ id: 'z', kind: 'box', op: 'add' }] });

		expect(out.isError).toBe(false);
		expect(saved().length).toBeLessThanOrEqual(5000);
	});
});

describe('the calling chat', () => {
	it("a call for chat A uses A's board even while B's board is open", async () => {
		const other = `${chat}-b`;
		const replaced: string[] = [];

		store.files.set(other, flowchart);
		setLiveBoard(other, { elementsText: () => '[]', replaceElements: (t) => replaced.push(t) });

		const out = await run('board_edit', { operations: [{ id: 'a1', kind: 'box', op: 'add' }] });

		setLiveBoard(other, null);
		expect(out.isError).toBe(false);
		expect(replaced).toHaveLength(0); // B's drawing was not touched
		expect(byId('a1')).toBeDefined(); // A's saved file got it
	});
});
