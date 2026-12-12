/**
 * Choosing from a list that loads a page at a time (the export picker, C-107). "Everything is selected" must still mean EVERY chat,
 * not only the pages loaded, or an export is silently cut. So the person's choice is two things: which loaded rows are ticked, and
 * `rest`: whether the chats not loaded yet are chosen too. Only a chat the person has seen can be unticked.
 */

/** The rows of `page` never shown before. They are remembered in `known`. */
export function newlyShown<T extends { id: string }>(known: Map<string, T>, page: T[]): T[] {
	const fresh = page.filter((row) => !known.has(row.id));

	for (const row of fresh) known.set(row.id, row);

	return fresh;
}

/** Whether the chats not loaded yet stay chosen after the header box is ticked or unticked. A search only touches the rows it shows. */
export function restAfterToggleAll(rest: boolean, on: boolean, searching: boolean): boolean {
	return searching ? rest : on;
}

/**
 * What to export. With `rest` on that is `every` chat (all of them, read once at the end) except the ones the person saw and unticked;
 * otherwise only the ticked chats they saw. `every` is null when nothing is left to load.
 */
export function chosen<T extends { id: string }>(known: Map<string, T>, selected: ReadonlySet<string>, rest: boolean, every: T[] | null): T[] {
	if (!rest || !every) return [...known.values()].filter((row) => selected.has(row.id));

	return every.filter((row) => !known.has(row.id) || selected.has(row.id));
}
