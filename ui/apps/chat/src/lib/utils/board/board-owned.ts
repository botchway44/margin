/**
 * Which elements the model made. The model may move or relabel what IT added without asking; anything of the person's goes through the removal approval
 * (services/board-gate.ts). So "the model's" has to be something a pasted drawing cannot claim: a marker on the element itself (`customData.by`) is not trusted,
 * because a pasted or loaded drawing can say anything. The record is the ids of the elements a successful `board_edit` created in THIS app, kept per chat:
 *   - in memory, while the app runs;
 *   - in the chat's saved board file as a top-level `modelIds` list, written only by this code (the saved-file write and the autosave both stamp it), so it
 *     survives closing the tab and restarting the app. Excalidraw's own scene never contains that key, and a drawing's elements cannot set it.
 * What this does NOT cover: an element the person edits stays the model's (its id is on the record), and anything made before this record existed is the person's.
 */
import { BOARD_LIMITS, isSafeId } from './board-file.ts';
import { isObject, type Json, type JsonObject, parseJson } from './json.ts';

const KEY = 'modelIds';
const mine = new Map<string, Set<string>>();

/** The ids the model created in this chat (never null; a copy cannot be changed by the caller). */
export const ownedBy = (chat: string): ReadonlySet<string> => new Set(mine.get(chat) ?? []);

/** Records ids the model created (all of them, in one call). */
export function adoptOwned(chat: string, ids: Iterable<string>): void {
	const have = mine.get(chat) ?? new Set<string>();

	for (const id of ids) if (isSafeId(id) && have.size < BOARD_LIMITS.MAX_ELEMENTS * 2) have.add(id);

	mine.set(chat, have);
}

const listOf = (file: Json | undefined): string[] => {
	const list = isObject(file) ? file[KEY] : undefined;

	return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];
};

/** The ids of the elements that are drawn (there and not deleted) in a board file's object. */
function liveIds(file: JsonObject): Set<string> {
	const list = Array.isArray(file.elements) ? file.elements : [];

	return new Set(
		list
			.filter(isObject)
			.filter((e) => e.isDeleted !== true && typeof e.id === 'string')
			.map((e) => String(e.id))
	);
}

/**
 * Takes the record that a saved board file carries into memory, and drops from the record every id whose element is gone or deleted in that file (so an id that is
 * reused later, by an imported drawing, is not the model's). The file is where the record is trusted from: only this code writes it (see the note at the top).
 */
export function hydrateOwned(chat: string, fileText: string | null): void {
	if (fileText === null) return;

	const file = parseJson(fileText);

	if (!isObject(file)) return;

	const live = liveIds(file);

	adoptOwned(
		chat,
		listOf(file).filter((id) => live.has(id))
	);

	const have = mine.get(chat);

	if (have) for (const id of [...have]) if (!live.has(id)) have.delete(id);
}

/** The model has made something in this chat that is still on the record (so a change on the board may need pruning). */
export const hasOwned = (chat: string): boolean => (mine.get(chat)?.size ?? 0) > 0;

/**
 * Drops from the record every id that is not in `drawn` (the ids on the board that are not deleted): the model removed it, or the person deleted it. An id that is reused
 * later (an imported drawing) is then the person's. Called after every removal the tools make and on every change the open board reports. Cheap when the record is empty.
 * It only sees a deletion this page saw: another window on the same chat, or an outside write to the file between two loads, can leave an id on the record.
 */
export function pruneOwnedIds(chat: string, drawn: readonly string[]): void {
	const have = mine.get(chat);

	if (!have || have.size === 0) return;

	const live = new Set(drawn);

	for (const id of [...have]) if (!live.has(id)) have.delete(id);
}

/** `pruneOwnedIds` for a scene's JSON text (the open board's `elementsText()`); an unreadable text changes nothing. */
export function pruneOwnedText(chat: string, elementsText: string): void {
	const list = parseJson(elementsText);

	if (Array.isArray(list)) pruneOwned(chat, list.filter(isObject));
}

/** `pruneOwnedIds` for elements (deleted ones are not drawn). */
export function pruneOwned(chat: string, elements: readonly JsonObject[]): void {
	pruneOwnedIds(chat, [...liveIds({ elements: [...elements] })]);
}

/**
 * The file's own keys with the record set from memory. Whatever `modelIds` the object came with is thrown away first: the record is never taken from a scene, a template
 * or a drawing, only from this module's memory, and only for ids that are drawn in the file.
 */
export function withOwned(chat: string, file: JsonObject): JsonObject {
	const rest: JsonObject = Object.fromEntries(Object.entries(file).filter(([key]) => key !== KEY));
	const live = liveIds(file);
	const ids = [...ownedBy(chat)].filter((id) => live.has(id));

	return ids.length === 0 ? rest : { ...rest, [KEY]: ids };
}

/** A scene's text (Excalidraw's JSON) with the record stamped on it (and any `modelIds` it came with removed); the text itself when it cannot be read. */
export function stampOwned(chat: string, sceneText: string): string {
	const file = parseJson(sceneText);

	return isObject(file) ? JSON.stringify(withOwned(chat, file)) : sceneText;
}
