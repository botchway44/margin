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

/** Takes the record that a saved board file carries into memory (the record only ever grows here: ids already known stay). */
export function hydrateOwned(chat: string, fileText: string | null): void {
	if (fileText === null) return;

	adoptOwned(chat, listOf(parseJson(fileText)));
}

/** The record as it should be written beside a scene: `modelIds` set on the file's own object. */
export function withOwned(chat: string, file: JsonObject): JsonObject {
	const ids = [...ownedBy(chat)];

	return ids.length === 0 ? file : { ...file, [KEY]: ids };
}

/** A scene's text (Excalidraw's JSON) with the record stamped on it; the text itself when there is nothing to record or it cannot be read. */
export function stampOwned(chat: string, sceneText: string): string {
	if (ownedBy(chat).size === 0) return sceneText;

	const file = parseJson(sceneText);

	return isObject(file) ? JSON.stringify(withOwned(chat, file)) : sceneText;
}
