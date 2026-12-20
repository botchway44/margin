/**
 * One-at-a-time per row: remote-db.ts's read-modify-write update must not overlap itself on the same row, or the slower write
 * lands last and undoes the other. Different keys never wait for each other.
 */
/** The tail of each row's update chain, by table and id. An entry is removed once its chain is idle. */
const rowChains = new Map<string, Promise<void>>();

export function enqueueRowUpdate<R>(key: string, run: () => Promise<R>): Promise<R> {
	const previous = rowChains.get(key) ?? Promise.resolve();
	const result = previous.then(run);
	// the chain only waits for settling, so a rejection never blocks the next update (the caller gets it from `result`)
	const tail: Promise<void> = result.then(
		() => undefined,
		() => undefined
	);
	rowChains.set(key, tail);
	void tail.then(() => {
		if (rowChains.get(key) === tail) rowChains.delete(key);
	});
	return result;
}

/**
 * Waits for the earlier work on EVERY key, then runs. Keys are taken in sorted order, so two batches that share rows cannot wait on each other.
 */
export function enqueueRowUpdates<R>(keys: string[], run: () => Promise<R>): Promise<R> {
	const [first, ...rest] = [...keys].sort();

	if (first === undefined) return run();

	return enqueueRowUpdate(first, () => enqueueRowUpdates(rest, run));
}
