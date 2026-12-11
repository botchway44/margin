/** Where the chat store saves the original text of summarized batches, per chat: chats/<chat>/episodes (null: not saved). */
const dirs = new Map<string, string>();

/** The folder the store keeps everything in (the parent of chats/ and me/), or null until the store has said. */
let data: string | null = null;

export function setEpisodesDir(convId: string, value: string | null): void {
	if (value === null) dirs.delete(convId);
	else dirs.set(convId, value);
}

/** The chat's own episodes folder, or null when the store has not said (an older store, or the chat is not loaded). */
export function episodesDir(convId: string): string | null {
	return dirs.get(convId) ?? null;
}

export function setDataDir(value: string | null): void {
	data = value;
}

export function dataDir(): string | null {
	return data;
}
