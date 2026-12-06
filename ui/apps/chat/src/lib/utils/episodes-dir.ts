/** Where the chat store saves the original text of summarized batches (null: not saved). */
let dir: string | null = null;

export function setEpisodesDir(value: string | null): void {
	dir = value;
}

export function episodesDir(): string | null {
	return dir;
}
