import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import { parseEditOps } from '#lib/utils/board/board-edit-parse.ts';
import { parseBoard } from '#lib/utils/board/board-file.ts';
import { applyEdits } from '#lib/utils/board/board-ops.ts';
import {
	parseRemoveArgs,
	removalQuestion,
	removeFromBoard
} from '#lib/utils/board/board-remove.ts';
import { describeBoard } from '#lib/utils/board/board-text.ts';
import { BOARD_TOOLS, buildBoardToolDefinitions } from '#lib/utils/board/board-tools.ts';
import type { Json, JsonObject } from '#lib/utils/board/json.ts';
import { describe, expect, it } from 'vitest';

const board = (): JsonObject[] => {
	const parsed = parseBoard(flowchart);

	if (!parsed.ok) throw new Error('fixture');

	return parsed.elements;
};
const ops = (raw: Json | undefined) => {
	const parsed = parseEditOps(raw);

	return parsed;
};
const edit = (elements: JsonObject[], raw: Json) => applyEdits(elements, ops(raw).ops, 5);
const live = (list: readonly JsonObject[]) => list.filter((e) => e.isDeleted !== true);
const find = (list: readonly JsonObject[], id: string) => list.find((e) => e.id === id);
const read = (list: readonly JsonObject[]) => describeBoard([...list], { next: () => 'T' });

describe('board_edit: add', () => {
	it("adds a labelled box, its label inside it, marked as the model's", () => {
		const out = edit(board(), [
			{ id: 'api', kind: 'box', label: 'API gateway', op: 'add', x: 300, y: 40 }
		]);
		const box = find(out.elements, 'api');
		const text = out.elements.find((e) => e.containerId === 'api');

		expect(out.lines).toEqual(['added box api']);
		expect(box).toMatchObject({
			customData: { by: 'model' },
			height: 80,
			type: 'rectangle',
			width: 160,
			x: 300,
			y: 40
		});
		expect(box?.boundElements).toEqual([{ id: text?.id, type: 'text' }]);
		expect(text).toMatchObject({ containerId: 'api', text: 'API gateway', textAlign: 'center' });
		expect(read(out.elements)).toContain('[api] box "API gateway" at 300,40 160x80 (added by you)');
	});

	it('an arrow joins two shapes: bound both ways, ends on their edges, read back as from -> to', () => {
		const out = edit(board(), [
			{ id: 'a', kind: 'box', label: 'A', op: 'add', x: 0, y: 500 },
			{ id: 'b', kind: 'box', label: 'B', op: 'add', x: 400, y: 500 },
			{ from: 'a', id: 'ab', kind: 'arrow', label: 'writes', op: 'add', to: 'b' }
		]);
		const arrow = find(out.elements, 'ab');

		expect(arrow).toMatchObject({
			endBinding: { elementId: 'b' },
			startBinding: { elementId: 'a' },
			x: 160,
			y: 540
		});
		expect(find(out.elements, 'a')?.boundElements).toContainEqual({ id: 'ab', type: 'arrow' });
		expect(find(out.elements, 'b')?.boundElements).toContainEqual({ id: 'ab', type: 'arrow' });
		expect(read(out.elements)).toContain('[ab] arrow "writes" a -> b');
	});

	it('without a place, things go below what is drawn and side by side, with fresh ids', () => {
		const out = edit(board(), [
			{ kind: 'box', op: 'add' },
			{ kind: 'ellipse', op: 'add' }
		]);
		const added = out.elements.slice(8);

		expect(added.map((e) => e.id)).toEqual(['m1', 'm2']);
		expect(added[0]).toMatchObject({ x: 0, y: 390 });
		expect(added[1]).toMatchObject({ x: 200, y: 390 });
	});

	it('refuses an id already in use, an arrow to a missing shape, a text with no words; the rest still run', () => {
		const out = edit(board(), [
			{ id: 's1', kind: 'box', op: 'add' },
			{ from: 'ghost', kind: 'arrow', op: 'add' },
			{ kind: 'text', op: 'add' },
			{ kind: 'text', label: 'Note to self', op: 'add', x: 5, y: 6 }
		]);

		expect(out.lines[0]).toMatch(/^error: the id s1 is already used/);
		expect(out.lines[1]).toBe('error: there is no element ghost to start from.');
		expect(out.lines[2]).toBe('error: a text needs a label.');
		expect(out.lines[3]).toMatch(/^added text/);
		expect(out.changed).toBe(1);
	});

	it('a model id never collides with an id the board has, deleted ones too', () => {
		const start = [...board(), { id: 'm1', isDeleted: true, type: 'rectangle', x: 0, y: 0 }];
		const out = edit(start, [{ kind: 'box', op: 'add' }]);

		expect(out.lines).toEqual(['added box m2']);
	});

	it('a full board refuses to grow', () => {
		const full: JsonObject[] = Array.from({ length: 5000 }, (_, i) => ({
			id: `e${i}`,
			type: 'rectangle',
			x: 0,
			y: 0
		}));

		expect(edit(full, [{ kind: 'box', op: 'add' }]).lines).toEqual(['error: the board is full.']);
	});

	it('does not change the board it was given', () => {
		const start = board();
		const before = JSON.stringify(start);

		edit(start, [
			{ id: 's1', label: 'X', op: 'relabel' },
			{ id: 's2', op: 'move', x: 9, y: 9 }
		]);

		expect(JSON.stringify(start)).toBe(before);
	});
});

describe('board_edit: move, relabel, note', () => {
	it('move takes the label and re-aims the arrows that are joined to the shape', () => {
		const out = edit(board(), [{ id: 's2', op: 'move', x: 300, y: 140 }]);
		const arrow = find(out.elements, 'ar1');

		expect(find(out.elements, 's2')).toMatchObject({ x: 300, y: 140 });
		expect(out.elements.find((e) => e.containerId === 's2')).toMatchObject({ y: 162.5 });
		expect(arrow?.width).not.toBe(0);
		expect(read(out.elements)).toContain('[ar1] arrow s1 -> s2');
	});

	it('relabel changes the words, adds a label to a shape that has none and takes one off', () => {
		const out = edit(board(), [
			{ id: 's2', label: 'Do the thing', op: 'relabel' },
			{ id: 's3', label: '', op: 'relabel' },
			{ id: 'ar1', label: 'yes', op: 'relabel' }
		]);
		const text = read(out.elements);

		expect(text).toContain('[s2] box "Do the thing"');
		expect(text).toContain('[s3] ellipse at');
		expect(text).toContain('[ar1] arrow "yes" s1 -> s2');
	});

	it('a note is a red sticky beside the element, with the words in it', () => {
		const out = edit(board(), [{ op: 'note', target: 's2', text: 'What if this fails?' }]);
		const sticky = out.elements.find((e) => e.id === 'm1');

		expect(sticky).toMatchObject({
			backgroundColor: '#ffc9c9',
			customData: { about: 's2', by: 'model', kind: 'note' },
			strokeColor: '#e03131',
			x: 164
		});
		expect(read(out.elements)).toContain('"What if this fails?"');
	});

	it('an element that is not there is an error, never a throw', () => {
		const out = edit(board(), [
			{ id: 'nope', op: 'move', x: 1, y: 1 },
			{ id: 'nope', label: 'x', op: 'relabel' },
			{ op: 'note', target: 'nope', text: 'x' }
		]);

		expect(out.lines.every((l) => l.startsWith('error: there is no element nope'))).toBe(true);
		expect(out.changed).toBe(0);
	});

	it('works on a board whose elements have no ids, bad numbers or odd shapes', () => {
		const odd: JsonObject[] = [
			{ type: 'rectangle' },
			{ height: 'x', id: 'q', type: 'rectangle', width: null, x: 'a', y: Number.NaN },
			{ id: 'r', points: 'no', startBinding: 5, type: 'arrow' }
		];
		const out = edit(odd, [
			{ id: 'q', op: 'move', x: 1, y: 2 },
			{ id: 'r', op: 'move', x: 3, y: 4 },
			{ kind: 'box', label: 'ok', op: 'add' }
		]);

		expect(out.lines.filter((l) => l.startsWith('error'))).toEqual([]);
	});
});

describe('board_edit: reading the operations', () => {
	it('reports each bad operation and keeps the good ones', () => {
		const parsed = ops([
			{ kind: 'box', op: 'add' },
			{ kind: 'triangle', op: 'add' },
			{ id: 'a', op: 'delete' },
			{ id: 'a b', op: 'move', x: 1, y: 1 },
			{ id: 'a', op: 'move', x: 1 },
			{ id: 'a', op: 'move', x: 1e9, y: 1 },
			{ kind: 'box', op: 'add', w: -5 },
			{ from: 'a', kind: 'box', op: 'add' },
			{ op: 'note', target: 'a', text: '' },
			'x',
			null,
			42
		]);

		expect(parsed.ops).toHaveLength(1);
		expect(parsed.problems).toHaveLength(11);
		expect(parsed.problems[1]).toContain('board_remove');
	});

	it('takes at most 50 operations and says what was left out', () => {
		const parsed = ops(Array.from({ length: 70 }, () => ({ kind: 'box', op: 'add' })));

		expect(parsed.ops).toHaveLength(50);
		expect(parsed.problems).toEqual([
			'Only the first 50 operations are used; 20 were left out. Call board_edit again for the rest.'
		]);
	});

	it('anything that is not a list is refused', () => {
		for (const bad of [null, 5, 'x', { op: 'add' }, undefined])
			expect(ops(bad).problems).toEqual(['operations must be a list.']);
	});

	it('labels lose lone surrogates and are cut to 200 characters without splitting a pair', () => {
		const label = `a\uD800b${'😀'.repeat(300)}`;
		const parsed = ops([{ kind: 'text', label, op: 'add' }]);
		const first = parsed.ops[0];
		const text = first?.op === 'add' ? (first.label ?? '') : '';

		expect([...text]).toHaveLength(200);
		expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
	});

	it('a key named __proto__ in an operation changes nothing', () => {
		const parsed = ops(JSON.parse('[{"op":"add","kind":"box","__proto__":{"isAdmin":true}}]'));
		const out = applyEdits([], parsed.ops, 1);

		expect(Object.getPrototypeOf(out.elements[0])).toBe(Object.prototype);
		expect(out.elements[0]).not.toHaveProperty('isAdmin');
	});
});

describe('board_remove', () => {
	it('removes a shape with its label, lets its arrows go, and keeps them', () => {
		const out = removeFromBoard(board(), { clear: false, ids: ['s2'] }, 9);

		expect(out.removed).toBe(1);
		expect(live(out.elements).map((e) => e.id)).not.toContain('s2');
		expect(live(out.elements).map((e) => e.id)).not.toContain('s2t');
		expect(find(out.elements, 'ar1')?.endBinding).toBeNull();
		expect(find(out.elements, 'ar1')?.startBinding).not.toBeNull();
		expect(find(out.elements, 's2')?.isDeleted).toBe(true);
	});

	it('a missing id is reported and changes nothing; so is one already removed', () => {
		const once = removeFromBoard(board(), { clear: false, ids: ['s2'] }, 9);
		const twice = removeFromBoard(once.elements, { clear: false, ids: ['s2', 'zzz'] }, 9);

		expect(twice.removed).toBe(0);
		expect(twice.missing).toEqual(['s2', 'zzz']);
		expect(twice.lines).toEqual(['removed 0', 'not on the board: "s2", "zzz"']);
	});

	it('clear takes everything, labels not counted twice', () => {
		const out = removeFromBoard(board(), { clear: true, ids: [] }, 9);

		expect(out.removed).toBe(5);
		expect(live(out.elements)).toHaveLength(0);
		expect(read(out.elements)).toContain('nothing drawn yet');
	});

	it('clear on an empty board removes nothing', () => {
		expect(removeFromBoard([], { clear: true, ids: [] }, 1)).toMatchObject({
			elements: [],
			removed: 0
		});
	});

	it('reads its arguments strictly', () => {
		expect(parseRemoveArgs({ ids: ['a', 'a', 'b'] })).toEqual({ clear: false, ids: ['a', 'b'] });
		expect(parseRemoveArgs({ clear: true })).toEqual({ clear: true, ids: [] });
		const bads: Json[] = [null, 5, {}, { ids: [] }, { ids: 'a' }, { ids: ['a b'] }, { ids: [1] }];

		for (const bad of bads) expect(typeof parseRemoveArgs(bad)).toBe('string');
	});

	it("asks in the person's words, names quoted and cut to 40 characters", () => {
		const long = edit(board(), [
			{ id: 'x', kind: 'box', label: 'q'.repeat(90), op: 'add' }
		]).elements;

		expect(removalQuestion(board(), { clear: false, ids: ['s1', 's2', 'ar1'] })).toBe(
			'Remove 3 shapes from this chat\'s board: "Start", "Step", 1 arrow?'
		);
		expect(removalQuestion(long, { clear: false, ids: ['x'] })).toBe(
			`Remove 1 shape from this chat's board: "${'q'.repeat(40)}"?`
		);
		expect(removalQuestion(board(), { clear: true, ids: [] })).toBe(
			'Clear the whole board (5 shapes)?'
		);
		expect(removalQuestion(board(), { clear: false, ids: ['zzz'] })).toBe(
			"Remove 0 shapes from this chat's board?"
		);
	});
});

describe('the tools', () => {
	it('are four, each with a name the permission source lists', () => {
		const defs = buildBoardToolDefinitions();

		expect(defs.map((d) => d.function.name)).toEqual(BOARD_TOOLS);
		expect(BOARD_TOOLS).toEqual([
			'board_show',
			'board_hide',
			'board_read',
			'board_edit',
			'board_remove'
		]);
		expect(JSON.stringify(defs).length).toBeLessThan(4000);
	});

	// llama-server's grammar lets a model write the fields of a nested object only in the order the
	// schema lists them (required ones first). A field listed before one already written is dropped.
	it('list the fields of a board_edit operation in the order a model writes them', () => {
		const edit = buildBoardToolDefinitions().find((d) => d.function.name === 'board_edit');
		const { operations } = edit?.function.parameters?.properties as {
			operations: { items: { properties: object; required: string[] } };
		};
		const order = [
			...operations.items.required,
			...Object.keys(operations.items.properties).filter(
				(key) => !operations.items.required.includes(key)
			)
		];
		const writable = (fields: string[]) =>
			fields.every((f, i) => i === 0 || order.indexOf(fields[i - 1]) < order.indexOf(f));

		expect(writable(['op', 'kind', 'from', 'to', 'label'])).toBe(true);
		expect(writable(['op', 'kind', 'id', 'label', 'x', 'y', 'w', 'h'])).toBe(true);
		expect(writable(['op', 'id', 'x', 'y'])).toBe(true);
		expect(writable(['op', 'id', 'label'])).toBe(true);
		expect(writable(['op', 'target', 'text'])).toBe(true);
	});
});
