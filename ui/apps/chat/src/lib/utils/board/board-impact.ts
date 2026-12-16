import { isDeleted, kindOf } from './board-file.ts';
import { Working } from './board-state.ts';
import { quoted } from './board-text.ts';
import { isObject, type Json, type JsonObject, str } from './json.ts';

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

/** The question on the approval card for an edit that changes the person's own drawing: names the shapes, in the person's words. */
export function editQuestion(elements: readonly JsonObject[], ids: readonly string[]): string {
	const work = new Working(elements, 0);
	const found = ids.map((id) => work.live(id)).filter((e): e is JsonObject => e !== undefined);
	// a label goes with its shape and an arrow is counted by its own name: the card counts what the person sees as shapes
	const shapes = found.filter((e) => str(e.containerId) === '');
	const counted = shapes.length > 0 ? shapes : found;
	const names = counted
		.map((e) => (kindOf(e) === 'text' ? e : (work.label(str(e.id)) ?? e)))
		.map((e) => str(e.text))
		.filter((t) => t !== '')
		.slice(0, 3)
		.map((t) => quoted(t.slice(0, NAME_MAX)));

	return `Change ${counted.length} of your ${counted.length === 1 ? 'shape' : 'shapes'} on this chat's board (move, new words or a label taken off)${names.length > 0 ? `: ${names.join(', ')}` : ''}?`;
}
