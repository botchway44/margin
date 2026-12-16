import { BOARD_LIMITS, isSafeId } from './board-file.ts';
import { ADD_KINDS, cleanLabel } from './board-make.ts';
import { isObject, type Json, type JsonObject } from './json.ts';

export interface Place {
	h?: number;
	w?: number;
	x?: number;
	y?: number;
}

export type EditOp =
	| ({ from?: string; id?: string; kind: string; label?: string; op: 'add'; to?: string } & Place)
	| { id: string; label: string; op: 'relabel' }
	| { id: string; op: 'move'; x: number; y: number }
	| { op: 'note'; target: string; text: string };

export interface ParsedOps {
	ops: EditOp[];
	/** one plain line for each operation that was refused or left out */
	problems: string[];
}

/** a coordinate or size a drawing could never use is refused: it would put a shape out of reach */
const LIMIT = 100_000;
const finite = (value: Json | undefined): value is number =>
	typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= LIMIT;

function place(raw: JsonObject, problems: string[], where: string): Place | null {
	const out: Place = {};
	const keys: (keyof Place)[] = ['x', 'y', 'w', 'h'];

	for (const key of keys) {
		const value = raw[key];

		if (value === undefined || value === null) continue;

		if (!finite(value) || ((key === 'w' || key === 'h') && value <= 0)) {
			problems.push(
				`${where}: ${key} must be a number${key === 'w' || key === 'h' ? ' above 0' : ''} and not huge.`
			);

			return null;
		}

		out[key] = value;
	}

	return out;
}

function ref(
	raw: Json | undefined,
	name: string,
	problems: string[],
	where: string,
	required: boolean
): string | null | undefined {
	if (raw === undefined || raw === null) {
		if (required) problems.push(`${where}: ${name} is missing.`);

		return required ? null : undefined;
	}

	if (typeof raw !== 'string' || !isSafeId(raw)) {
		problems.push(
			`${where}: ${name} is not an element id (letters, digits, _ and -, at most ${BOARD_LIMITS.MAX_ID}).`
		);

		return null;
	}

	return raw;
}

function parseOne(raw: Json, where: string, problems: string[]): EditOp | null {
	if (!isObject(raw)) {
		problems.push(`${where}: not an operation.`);

		return null;
	}

	const text = (key: string): string | undefined =>
		typeof raw[key] === 'string' ? cleanLabel(String(raw[key])) : undefined;

	switch (raw.op) {
		case 'add': {
			const kind = typeof raw.kind === 'string' ? raw.kind : '';

			if (!Object.hasOwn(ADD_KINDS, kind)) {
				problems.push(`${where}: kind must be one of ${Object.keys(ADD_KINDS).join(', ')}.`);

				return null;
			}

			const spot = place(raw, problems, where);
			const id = ref(raw.id, 'id', problems, where, false);
			const from = ref(raw.from, 'from', problems, where, false);
			const to = ref(raw.to, 'to', problems, where, false);

			if (spot === null || id === null || from === null || to === null) return null;

			if (kind !== 'arrow' && kind !== 'line' && (from !== undefined || to !== undefined)) {
				problems.push(`${where}: only an arrow or a line has from and to.`);

				return null;
			}

			return {
				...spot,
				...(from === undefined ? {} : { from }),
				...(id === undefined ? {} : { id }),
				kind,
				...(text('label') === undefined ? {} : { label: text('label') }),
				op: 'add',
				...(to === undefined ? {} : { to })
			};
		}

		case 'move': {
			const id = ref(raw.id, 'id', problems, where, true);

			if (id === null || id === undefined) return null;

			if (!finite(raw.x) || !finite(raw.y)) {
				problems.push(`${where}: move needs x and y as numbers.`);

				return null;
			}

			return { id, op: 'move', x: raw.x, y: raw.y };
		}

		case 'relabel': {
			const id = ref(raw.id, 'id', problems, where, true);
			const label = text('label');

			if (id === null || id === undefined) return null;

			if (label === undefined) {
				problems.push(`${where}: relabel needs a label.`);

				return null;
			}

			return { id, label, op: 'relabel' };
		}

		case 'note': {
			const target = ref(raw.target, 'target', problems, where, true);
			const words = text('text');

			if (target === null || target === undefined) return null;

			if (words === undefined || words === '') {
				problems.push(`${where}: a note needs text.`);

				return null;
			}

			return { op: 'note', target, text: words };
		}

		default:
			problems.push(
				`${where}: op must be add, move, relabel or note (to delete, use board_remove).`
			);

			return null;
	}
}

/**
 * The operations of a board_edit call, checked one by one. A bad one is reported and left out; the good ones still run. At most 50 are read; the rest are said to be left out.
 * Never throws, whatever the model sent.
 */
export function parseEditOps(raw: Json | undefined): ParsedOps {
	const problems: string[] = [];

	if (!Array.isArray(raw)) return { ops: [], problems: ['operations must be a list.'] };

	const ops: EditOp[] = [];

	raw.slice(0, BOARD_LIMITS.MAX_OPS).forEach((item, i) => {
		const op = parseOne(item, `operation ${i + 1}`, problems);

		if (op !== null) ops.push(op);
	});

	if (raw.length > BOARD_LIMITS.MAX_OPS)
		problems.push(
			`Only the first ${BOARD_LIMITS.MAX_OPS} operations are used; ${raw.length - BOARD_LIMITS.MAX_OPS} were left out. Call board_edit again for the rest.`
		);

	return { ops, problems };
}
