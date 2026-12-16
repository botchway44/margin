import { type EditOp } from './board-edit-parse.ts';
import { isDeleted } from './board-file.ts';
import { ADD_KINDS, baseElement, centeredIn, SIZE, textElement, textSize } from './board-make.ts';
import { reroute } from './board-reroute.ts';
import { centerOf, edgePoint, withBound, Working } from './board-state.ts';
import { isObject, type JsonObject, num, str } from './json.ts';

export interface EditResult {
	/** how many operations changed the board */
	changed: number;
	/** the whole list, deleted elements included, ready to save */
	elements: JsonObject[];
	/** one plain line for each operation */
	lines: string[];
}

/** The fields a label's text element takes when its words change: the text, its size, and its place centered in the container. */
function labelFields(container: JsonObject, label: string): JsonObject {
	return {
		...centeredIn(container, label),
		height: textSize(label).h,
		originalText: label,
		text: label,
		width: textSize(label).w
	};
}

/** Give `container` a label, or change its label (an empty label takes it away). False when the board has no room for a new label (nothing was changed). */
function setLabel(work: Working, container: JsonObject, label: string): boolean {
	const id = str(container.id);
	const old = work.label(id);

	if (old) {
		if (label === '') work.patch(str(old.id), { isDeleted: true });
		else work.patch(str(old.id), { ...labelFields(container, label) });

		return true;
	}

	if (label === '') return true;

	if (work.full) return false;

	const text = textElement(
		work.fresh(),
		label,
		centeredIn(container, label),
		container,
		work.now,
		work.counter
	);

	work.add(text);
	const fresh = work.live(id) ?? container;

	work.patch(id, {
		boundElements: [
			...(Array.isArray(fresh.boundElements) ? fresh.boundElements.filter(isObject) : []),
			{ id: str(text.id), type: 'text' }
		]
	});

	return true;
}

const FULL = 'error: the board is full.';

function addOne(work: Working, op: Extract<EditOp, { op: 'add' }>): string {
	if (op.id !== undefined && work.used.has(op.id))
		return `error: the id ${op.id} is already used. Pick another or leave id out.`;

	const type = ADD_KINDS[op.kind];
	const id = op.id ?? work.fresh();
	const label = op.label ?? '';

	// the shape and its label are two elements: both must fit
	if (work.room < (label === '' || op.kind === 'text' ? 1 : 2)) return FULL;

	if (op.kind === 'text') {
		if (label === '') return 'error: a text needs a label.';

		const spot = op.x !== undefined && op.y !== undefined ? { x: op.x, y: op.y } : { ...work.next };

		work.add(textElement(id, label, spot, null, work.now, work.counter));
		work.next = { x: spot.x + textSize(label).w + SIZE.gap, y: work.next.y };

		return `added text ${id}`;
	}

	if (op.kind === 'arrow' || op.kind === 'line') return addArrow(work, op, id, type, label);

	const w = op.w ?? SIZE.box.w;
	const h = op.h ?? SIZE.box.h;
	const placed = op.x !== undefined && op.y !== undefined;
	const spot = placed ? { x: op.x ?? 0, y: op.y ?? 0 } : { ...work.next };
	const shape = baseElement(id, type, { h, w, x: spot.x, y: spot.y }, work.now, work.counter);

	work.add({ ...shape, roundness: type === 'rectangle' ? { type: 3 } : null });

	if (!placed) work.next = { x: spot.x + w + SIZE.gap, y: work.next.y };

	const made = work.live(id);

	if (made && label !== '') setLabel(work, made, label);

	return `added ${op.kind} ${id}`;
}

function addArrow(
	work: Working,
	op: Extract<EditOp, { op: 'add' }>,
	id: string,
	type: string,
	label: string
): string {
	const from = op.from === undefined ? undefined : work.live(op.from);
	const to = op.to === undefined ? undefined : work.live(op.to);

	if (op.from !== undefined && !from) return `error: there is no element ${op.from} to start from.`;

	if (op.to !== undefined && !to) return `error: there is no element ${op.to} to end at.`;

	const free = op.x !== undefined && op.y !== undefined ? { x: op.x, y: op.y } : undefined;
	const fromC = from ? centerOf(from) : undefined;
	const toC = to ? centerOf(to) : undefined;
	const far = free ?? (fromC ? { x: fromC.x + SIZE.box.w + 80, y: fromC.y } : undefined);
	const back = free ?? (toC ? { x: toC.x - SIZE.box.w - 80, y: toC.y } : undefined);
	const start = from
		? edgePoint(from, toC?.x ?? far?.x ?? 0, toC?.y ?? far?.y ?? 0)
		: (back ?? free ?? { ...work.next });
	const end = to
		? edgePoint(to, fromC?.x ?? start.x, fromC?.y ?? start.y)
		: (far ?? { x: start.x + (op.w ?? 120), y: start.y + (op.h ?? 0) });
	const arrow = baseElement(
		id,
		type,
		{ h: Math.abs(end.y - start.y), w: Math.abs(end.x - start.x), x: start.x, y: start.y },
		work.now,
		work.counter
	);
	const bound = op.kind === 'arrow';

	if (work.room < (label === '' ? 1 : 2)) return FULL;

	work.add({
		...arrow,
		endArrowhead: bound ? 'arrow' : null,
		endBinding: bound && to ? { elementId: str(to.id), focus: 0, gap: 4 } : null,
		points: [
			[0, 0],
			[end.x - start.x, end.y - start.y]
		],
		roundness: { type: 2 },
		startArrowhead: null,
		startBinding: bound && from ? { elementId: str(from.id), focus: 0, gap: 4 } : null
	});

	if (bound && from) work.patch(str(from.id), { boundElements: withBound(from, id) });

	if (bound && to)
		work.patch(str(to.id), { boundElements: withBound(work.live(str(to.id)) ?? to, id) });

	const made = work.live(id);

	if (made && label !== '') setLabel(work, made, label);

	return `added ${op.kind} ${id}`;
}

function moveOne(work: Working, id: string, x: number, y: number): string {
	const target = work.live(id);

	if (!target) return `error: there is no element ${id}.`;

	const label = work.label(id);
	const moved = work.patch(id, { x, y });

	if (moved && label) work.patch(str(label.id), centeredIn(moved, str(label.text)));

	for (const arrow of work.list.filter((e) => !isDeleted(e) && str(e.type) === 'arrow')) {
		const bound = [arrow.startBinding, arrow.endBinding].some(
			(b) => isObject(b) && str(b.elementId) === id
		);

		if (bound) reroute(work, arrow);
	}

	return `moved ${id}`;
}

function relabelOne(work: Working, id: string, label: string): string {
	const target = work.live(id);

	if (!target) return `error: there is no element ${id}.`;

	if (str(target.type) === 'text') {
		// a text (free, or the label inside a shape): only its words change, so its style, groups and place in the shape stay
		if (label === '')
			return 'error: a text cannot have an empty label. Use board_remove to take it away, or relabel the shape it is in.';

		const container =
			str(target.containerId) === '' ? undefined : work.live(str(target.containerId));
		const size = textSize(label);

		work.patch(id, {
			...(container ? labelFields(container, label) : {}),
			height: size.h,
			originalText: label,
			text: label,
			width: size.w
		});

		return `relabelled ${id}`;
	}

	if (!setLabel(work, target, label)) return FULL;

	return label === '' ? `took the label off ${id}` : `relabelled ${id}`;
}

function noteOne(work: Working, targetId: string, words: string): string {
	const target = work.live(targetId);

	if (!target) return `error: there is no element ${targetId} to put a note beside.`;

	if (work.room < 2) return FULL;

	const id = work.fresh();
	const sticky = baseElement(
		id,
		'rectangle',
		{ h: 90, w: 190, x: num(target.x) + Math.abs(num(target.width)) + 24, y: num(target.y) },
		work.now,
		work.counter
	);

	work.add({
		...sticky,
		backgroundColor: '#ffc9c9',
		customData: { about: targetId, by: 'model', kind: 'note' },
		strokeColor: '#e03131'
	});

	const made = work.live(id);

	if (made) setLabel(work, made, words);

	return `added note ${id} beside ${targetId}`;
}

/**
 * Do the operations of one board_edit, in order, on a copy of the board. Pure: nothing is stored or drawn here. An operation that cannot run (an element that is not there,
 * an id already used) says why in its line and the rest still run. `now` is the clock for the elements' `updated`.
 */
export function applyEdits(
	elements: readonly JsonObject[],
	ops: readonly EditOp[],
	now: number
): EditResult {
	const work = new Working(elements, now);
	const lines: string[] = [];

	let changed = 0;

	for (const op of ops) {
		const line =
			op.op === 'add'
				? addOne(work, op)
				: op.op === 'move'
					? moveOne(work, op.id, op.x, op.y)
					: op.op === 'relabel'
						? relabelOne(work, op.id, op.label)
						: noteOne(work, op.target, op.text);

		if (!line.startsWith('error')) changed++;

		lines.push(line);
	}

	return { changed, elements: work.saved(), lines };
}
