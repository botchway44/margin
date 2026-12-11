/**
 * The paging of ONE open chat (C-106): the messages held are a WINDOW at the newest end of the chat's current branch, not the
 * whole chat. Opening reads the newest page; scrolling up adds the next older page above (`loadOlder`); a jump to a message that
 * is not held reads older pages until it is (`loadThrough`); a branch change reads the window again (`reload`).
 *
 * Two loads at once share one request; an answer that arrives after the chat changed (or after a reload) is thrown away.
 * The window itself is the store's `activeMessages`; this class only reads and writes it through `window`.
 */
import {
	CHAT_PAGE_SIZE,
	type PathFetcher,
	type PathPage,
	type PathSiblings
} from '#lib/services/chat-path.service.ts';
import { StoreError } from '#lib/services/store-error.ts';
import { mergeOlder } from '#lib/utils/merge-older.ts';
import { SvelteMap } from 'svelte/reactivity';

/** the largest window a reload asks for in one go (the store cuts a page to this) */
const RELOAD_LIMIT = 200;

export interface MessageWindow {
	get(): DatabaseMessage[];
	set(next: DatabaseMessage[]): void;
}

export class ChatPaging {
	/** why the last older page failed; null when it did not */
	error = $state<string | null>(null);
	/** older messages exist above the window */
	hasOlder = $state(false);
	/** a page of older messages is on its way (skeleton rows above the first message) */
	loadingOlder = $state(false);
	/** the chat's system prompt, held apart: it sits above the window and the form must still know it exists */
	system = $state<DatabaseMessage | null>(null);
	private convId: string | null = null;
	private cursor: string | null = null;
	private generation = 0;
	private inFlight: Promise<void> | null = null;
	private readonly siblings = new SvelteMap<string, PathSiblings>();

	/** A chat just made on this screen: nothing is above its (empty) window, and later reloads know which chat they are for. */
	begin(convId: string): void {
		this.reset();
		this.convId = convId;
	}

	constructor(
		private readonly window: MessageWindow,
		private readonly fetchPage: PathFetcher
	) {}

	/** Adds the next older page above the window. Calls that arrive while one is loading share it. */
	loadOlder(): Promise<void> {
		if (this.inFlight) return this.inFlight;

		if (!this.hasOlder || !this.convId || !this.cursor) return Promise.resolve();

		const convId = this.convId;
		const cursor = this.cursor;
		const generation = this.generation;
		const run = (async () => {
			this.loadingOlder = true;
			this.error = null;

			try {
				const page = await this.fetchPage(convId, { cursor, limit: CHAT_PAGE_SIZE });

				if (generation === this.generation) this.take(page, 'older');
			} catch (error) {
				if (generation !== this.generation) return;

				// the message the cursor points at is gone (deleted, or the branch changed): asking again would repeat the dead cursor
				if (error instanceof StoreError && error.status === 400) {
					this.inFlight = null;
					await this.reload();

					return;
				}

				this.error = error instanceof Error ? error.message : String(error);
			} finally {
				if (generation === this.generation) {
					this.loadingOlder = false;
					this.inFlight = null;
				}
			}
		})();

		this.inFlight = run;

		return run;
	}

	/** Makes sure a message is held, reading older pages until it is. False when it is not on this chat's current branch. */
	async loadThrough(messageId: string): Promise<boolean> {
		if (this.window.get().some((m) => m.id === messageId)) return true;

		// a scroll-up page may be on its way and may hold it (no await when there is none: the request below must be registered in this same step)
		if (this.inFlight) await this.inFlight;

		if (this.window.get().some((m) => m.id === messageId)) return true;

		if (!this.hasOlder || !this.convId || !this.cursor) return false;

		const convId = this.convId;
		const cursor = this.cursor;
		const generation = this.generation;

		let reached = false;

		const run = (async () => {
			this.loadingOlder = true;

			try {
				const page = await this.fetchPage(convId, {
					cursor,
					limit: CHAT_PAGE_SIZE,
					through: messageId
				});

				if (generation !== this.generation) return;

				this.take(page, 'older');
				reached = true;
			} catch {
				// not on the current branch (the store says so with a 400), or the store did not answer
			} finally {
				if (generation === this.generation) {
					this.loadingOlder = false;
					this.inFlight = null;
				}
			}
		})();

		this.inFlight = run; // a scroll-up load that starts now shares this request

		await run;

		return reached;
	}

	/** Opens a chat: reads its newest page. Returns the page, or null when the chat changed while it was coming. `beforeApply` runs in the same synchronous block that sets the window. Errors are thrown to the caller (an error page with Retry). */
	async open(convId: string, beforeApply?: () => void): Promise<PathPage | null> {
		this.reset();

		const generation = this.generation;
		const page = await this.fetchPage(convId, { limit: CHAT_PAGE_SIZE });

		if (generation !== this.generation) return null;

		// the caller sets the open chat in the same synchronous block, so nothing sees the new chat with the old chat's messages
		beforeApply?.();
		this.convId = convId;
		this.take(page, 'replace');
		this.system = page.system;

		return page;
	}

	/** Re-reads the sibling info only (a branch was made or removed) and leaves the messages as they are. */
	async refreshSiblings(): Promise<void> {
		const convId = this.convId;

		if (!convId) return;

		// It changes no message, so it does not cancel a load that is under way (a jump above the window, an older page): it waits for it, then reads
		// the siblings of everything held. It only drops its own answer when another chat is opened or the branch changed meanwhile.
		if (this.inFlight) await this.inFlight;

		if (this.convId !== convId) return;

		const generation = this.generation;
		const oldest =
			this.window.get().find((m) => m.type !== 'root' && m.role !== 'system')?.id ?? null;

		const covered = this.window.get().map((m) => m.id);

		try {
			const page = await this.fetchPage(convId, { limit: CHAT_PAGE_SIZE, through: oldest });

			if (generation !== this.generation) return;

			// only what this read covers is replaced: an older page that landed meanwhile keeps its sibling info
			for (const id of covered) this.siblings.delete(id);

			for (const [id, info] of Object.entries(page.siblings)) this.siblings.set(id, info);
		} catch {
			await this.reload();
		}
	}

	/**
	 * Reads the window again after something changed the branch (switch, regenerate, edit, delete): the same stretch as is held now,
	 * so the person does not lose what they scrolled to (`fresh`: just the newest page). If the oldest held message is no longer on the branch, the newest page.
	 */
	async reload(fresh = false): Promise<void> {
		const convId = this.convId;

		if (!convId) return;

		this.supersede();

		const held = this.window.get();
		// `fresh`: a switch to another branch lands at that branch's end, so only the newest page is read
		const oldest = fresh
			? null
			: (held.find((m) => m.type !== 'root' && m.role !== 'system')?.id ?? null);
		const generation = this.generation;

		let page: PathPage;

		try {
			page = await this.fetchPage(convId, {
				limit: Math.min(Math.max(held.length, CHAT_PAGE_SIZE), RELOAD_LIMIT),
				through: oldest
			});
		} catch {
			page = await this.fetchPage(convId, { limit: CHAT_PAGE_SIZE });
		}

		if (generation !== this.generation) return;

		this.take(page, 'replace');
		this.system = page.system;
	}

	/** Forgets the chat (closed, or another one opened). Answers still on their way are dropped. */
	reset(): void {
		this.generation++;
		this.convId = null;
		this.cursor = null;
		this.inFlight = null;
		this.hasOlder = false;
		this.loadingOlder = false;
		this.error = null;
		this.system = null;
		this.siblings.clear();
	}

	/** Sibling info for a message of the window, or null when it has none (it is an only child). */
	siblingsOf(messageId: string): PathSiblings | null {
		return this.siblings.get(messageId) ?? null;
	}

	/** What was asked before this moment is out of date (the window was changed by hand, or the branch is about to change): its answer must not land. */
	supersede(): void {
		this.generation++;
		this.inFlight = null;
		this.loadingOlder = false;
	}

	private take(page: PathPage, mode: 'replace' | 'older'): void {
		if (mode === 'replace') {
			this.window.set(page.items);
			this.siblings.clear();
		} else {
			const merged = mergeOlder(this.window.get(), page.items);

			// the system prompt is held at the top when it was added to the window; an older page must not land above it
			this.window.set([
				...merged.filter((m) => m.role === 'system'),
				...merged.filter((m) => m.role !== 'system')
			]);
		}

		for (const [id, info] of Object.entries(page.siblings)) this.siblings.set(id, info);

		this.cursor = page.nextCursor;
		this.hasOlder = page.hasMore;
	}
}
