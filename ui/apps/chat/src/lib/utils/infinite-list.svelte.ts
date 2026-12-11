/**
 * One way every long list loads: a page at a time, newest first, with a cursor the store gave for the next page.
 * A list never holds "everything": it holds the pages the person has scrolled to. The first page shows skeletons,
 * the next page appends below without moving what is shown, and a failed page keeps what is there and can be retried.
 */
export interface Page<T> {
	items: T[];
	/** opaque: handed back to the store as it came */
	nextCursor: string | null;
	hasMore: boolean;
}

export class InfiniteList<T> {
	/** why the last page failed; null when it did not */
	error = $state<string | null>(null);
	hasMore = $state(false);
	items = $state<T[]>([]);
	/** the first page has come (skeletons until then) */
	loaded = $state(false);
	/** the next page is on its way (skeleton rows under the list) */
	loadingMore = $state(false);
	private cursor: string | null = null;
	/** bumped by every reset, so an answer that was asked before it is thrown away */
	private generation = 0;
	private inFlight: Promise<void> | null = null;

	constructor(
		private readonly loadPage: (cursor: string | null) => Promise<Page<T>>,
		private readonly keyOf: (item: T) => string,
		/** the value the list is ordered by, newest (largest) first; lets a refresh drop rows deleted from the top */
		private readonly orderOf?: (item: T) => number
	) {}

	/** Starts again from the newest page: sorting changed, the search text changed, or a bulk change happened. */
	async loadFirst(): Promise<void> {
		const generation = ++this.generation;

		this.inFlight = null;
		this.loadingMore = false;
		this.error = null;

		try {
			const page = await this.loadPage(null);

			if (generation !== this.generation) return;

			this.items = page.items;
			this.cursor = page.nextCursor;
			this.hasMore = page.hasMore;
			this.loaded = true;
		} catch (error) {
			if (generation !== this.generation) return;

			this.error = error instanceof Error ? error.message : String(error);
			this.loaded = true;
		}
	}

	/** Adds the next page. Calls that arrive while one is loading share it, so a busy scroll event makes one request. */
	loadMore(): Promise<void> {
		if (this.inFlight) return this.inFlight;

		if (!this.hasMore || !this.loaded) return Promise.resolve();

		const generation = this.generation;
		const run = (async () => {
			this.loadingMore = true;
			this.error = null;

			try {
				const page = await this.loadPage(this.cursor);

				if (generation !== this.generation) return;

				const known = new Set(this.items.map(this.keyOf));

				this.items = [...this.items, ...page.items.filter((item) => !known.has(this.keyOf(item)))];
				this.cursor = page.nextCursor;
				this.hasMore = page.hasMore;
			} catch (error) {
				if (generation === this.generation) this.error = error instanceof Error ? error.message : String(error);
			} finally {
				if (generation === this.generation) {
					this.loadingMore = false;
					this.inFlight = null;
				}
			}
		})();

		this.inFlight = run;

		return run;
	}

	/** Puts a row on top (a chat just made, or one just touched) without asking the store. */
	prepend(item: T): void {
		const key = this.keyOf(item);

		this.items = [item, ...this.items.filter((existing) => this.keyOf(existing) !== key)];
	}

	/**
	 * Asks for the newest page again (a poll) and merges it: new rows go on top, rows that changed are replaced, and the older
	 * pages already loaded stay. Rows newer than the end of the fresh page that it no longer has were deleted, so they go.
	 */
	async refreshHead(): Promise<void> {
		if (!this.loaded) return this.loadFirst();

		const generation = this.generation;

		try {
			const page = await this.loadPage(null);

			if (generation !== this.generation) return;

			if (!page.hasMore || !this.orderOf || page.items.length === 0) {
				// the whole list fits in the fresh page, or there is no order to merge by: the fresh page is the list
				this.items = page.items;
				this.cursor = page.nextCursor;
				this.hasMore = page.hasMore;
				this.error = null;

				return;
			}

			const orderOf = this.orderOf;
			const fresh = new Set(page.items.map(this.keyOf));
			const floor = Math.min(...page.items.map(orderOf));
			// loaded rows older than the fresh page's last row are the part not re-asked; what is newer and missing is gone
			const tail = this.items.filter((item) => !fresh.has(this.keyOf(item)) && orderOf(item) < floor);

			this.items = [...page.items, ...tail];

			if (tail.length === 0) {
				this.cursor = page.nextCursor;
				this.hasMore = page.hasMore;
			}

			this.error = null;
		} catch (error) {
			if (generation === this.generation) this.error = error instanceof Error ? error.message : String(error);
		}
	}

	remove(keys: string[]): void {
		const gone = new Set(keys);

		this.items = this.items.filter((item) => !gone.has(this.keyOf(item)));
	}
}
