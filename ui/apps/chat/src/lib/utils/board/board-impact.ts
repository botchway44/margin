import { isDeleted, kindOf } from './board-file.ts';
import { Working } from './board-state.ts';
import { quoted } from './board-text.ts';
import { isObject, type Json, type JsonObject, num, str } from './json.ts';

/** the fields that move on with every change and say nothing about what changed */
const BOOKKEEPING = new Set(['updated', 'version', 'versionNonce']);
const NAME_MAX = 40;
const same = (a: Json | undefined, b: Json | undefined): boolean =>
	JSON.stringify(a) === JSON.stringify(b);

/** The fields that differ between an element before and after a change. */
function changedFields(before: JsonObject, after: JsonObject): string[] {
	const keys = new Set([...Object.keys(before), ...Object.keys(after)]);

	return [...keys].filter((key) => !BOOKKEEPING.has(key) && !same(before[key], after[key]));
}

const boundIds = (element: JsonObject): Json[] =>
	Array.isArray(element.boundElements) ? element.boundElements : [];

/** An arrow that the model drew from or to a shape is listed on the shape's `boundElements`: that one added entry is not a change of the person's shape. */
function onlyNewArrows(before: JsonObject, after: JsonObject): boolean {
	const had = boundIds(before);
	const now = boundIds(after);

	return (
		had.every((entry) => now.some((n) => same(n, entry))) &&
		now
			.filter((n) => !had.some((entry) => same(entry, n)))
			.every((n) => isObject(n) && str(n.type) === 'arrow')
	);
}

/**
 * The ids of the elements that were there and are NOT on the model's record, and that a change moved, reworded, took a label off, restyled or deleted. These are the person's
 * own drawing: a change to them is asked about like a removal. (A change that only lists a new arrow of the model's on a shape, or adds an element, is not one.) Pure.
 */
export function personsTouched(
	before: readonly JsonObject[],
	after: readonly JsonObject[],
	owned: ReadonlySet<string>
): string[] {
	const now = new Map<string, JsonObject>();

	for (const element of after) now.set(str(element.id), element);

	const touched: string[] = [];

	for (const old of before) {
		const id = str(old.id);

		if (id === '' || owned.has(id) || isDeleted(old)) continue;

		const next = now.get(id);

		if (!next) continue;

		const fields = changedFields(old, next);

		if (fields.length === 0) continue;

		if (fields.length === 1 && fields[0] === 'boundElements' && onlyNewArrows(old, next)) continue;

		touched.push(id);
	}

	return touched;
}

const SHOWN = 3;
const WORDS_MAX = 40;

/** What one change IS, in the person's words: new words (quoted, cut), a label taken off, a move by dx,dy, or just that it changed. All text is quoted and cleaned. */
function describeChange(before: JsonObject, after: JsonObject, name: string): string {
	const isText = str(before.type) === 'text';
	const what = isText && str(before.containerId) !== '' ? 'label' : kindOf(before);
	const old = isText ? ` ${quoted(str(before.text).slice(0, NAME_MAX))}` : name;

	if (isDeleted(after)) return `${what}${old} taken off`;

	if (isText && str(after.text) !== str(before.text))
		return `${old === '' ? what : old.trim()} reworded to ${quoted(str(after.text).slice(0, WORDS_MAX))}`;

	const dx = Math.round(num(after.x) - num(before.x));
	const dy = Math.round(num(after.y) - num(before.y));

	if (dx !== 0 || dy !== 0) return `${name === '' ? what : name.trim()} moved by ${dx},${dy}`;

	return `${name === '' ? what : name.trim()} changed`;
}

/**
 * The question on the approval card for an edit that changes the person's own drawing: for each shape it says what the change IS (new words, a label taken off, a move by dx,dy),
 * in the person's words, at most three and then "+N more". `before` and `after` are the board around the edit; `ids` the shapes it changes (personsTouched).
 */
export function editQuestion(
	before: readonly JsonObject[],
	after: readonly JsonObject[],
	ids: readonly string[]
): string {
	const old = new Working(before, 0);
	const now = new Map(after.map((e) => [str(e.id), e]));
	const touched = new Set(ids);
	const found = ids
		.map((id) => old.list.find((e) => str(e.id) === id))
		.filter((e): e is JsonObject => e !== undefined);
	// a label that only moves with its shape is part of that shape's change
	const own = found.filter(
		(e) =>
			!(
				str(e.containerId) !== '' &&
				touched.has(str(e.containerId)) &&
				!isDeleted(now.get(str(e.id)) ?? e) &&
				str(now.get(str(e.id))?.text) === str(e.text)
			)
	);
	const shapes = found.filter((e) => str(e.containerId) === '');
	const counted = shapes.length > 0 ? shapes : found;
	const lines = own.flatMap((e) => {
		const next = now.get(str(e.id));

		if (!next) return [];

		const label = old.label(str(e.id));
		const name = label ? ` ${quoted(str(label.text).slice(0, NAME_MAX))}` : '';

		return [describeChange(e, next, name)];
	});
	const parts = [
		...lines.slice(0, SHOWN),
		...(lines.length > SHOWN ? [`+${lines.length - SHOWN} more`] : [])
	];

	return `Change ${counted.length} of your ${counted.length === 1 ? 'shape' : 'shapes'} on this chat's board${parts.length > 0 ? `: ${parts.join('; ')}` : ''}?`;
}
