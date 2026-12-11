/**
 * The part of the open chat's current branch that lies ABOVE the window (C-243). The window holds the newest page (C-106); what counts the
 * chat (the Context tab, the compact button, a summary's size before) must see the whole branch, so the older messages are read once when a chat
 * opens or its branch changes, and joined to the window on demand. They are not drawn; only counted.
 */
import type { DatabaseMessage } from '#lib/types/database.js';

export class BranchAbove {
	/** The branch before the window, as read (never the window itself: it is already in memory there): it may overlap what an older page has since loaded (see `before`). */
	private held = $state.raw<DatabaseMessage[]>([]);
	private generation = 0;
	private inFlight: Promise<void> = Promise.resolve();

	/** Forgets what was read (another chat, or the branch changed): an answer still coming is dropped. */
	clear(): void {
		this.generation++;
		this.held = [];
	}

	/** The ids of what is kept above the window (for tests of the memory shape). */
	get heldIds(): string[] {
		return this.held.map((m) => m.id);
	}

	/**
	 * Reads the whole branch with `read` and keeps only what lies before the first message of the window as it is when the answer lands, so the
	 * window (and its image data) is not held twice. Nothing is read when the chat is all in the window.
	 */
	refresh(
		needed: boolean,
		read: () => Promise<DatabaseMessage[]>,
		windowFirst: () => DatabaseMessage | undefined = () => undefined
	): Promise<void> {
		this.clear();

		if (!needed) return (this.inFlight = Promise.resolve());

		const generation = this.generation;

		this.inFlight = (async () => {
			try {
				const path = await read();

				if (generation !== this.generation) return;

				const first = windowFirst();
				const at = first ? path.findIndex((m) => m.id === first.id) : -1;

				this.held = at < 0 ? path : path.slice(0, at);
			} catch {
				// not counted above the window until the next change; the window still counts
			}
		})();

		return this.inFlight;
	}

	/** A message that was deleted (the system prompt placeholder): it is no longer on the branch, so it is no longer counted. */
	forget(id: string): void {
		if (this.held.some((m) => m.id === id)) this.held = this.held.filter((m) => m.id !== id);
	}

	/** An older page joined the window: what it now holds is no longer "above", so it stops being kept here. */
	trim(first: DatabaseMessage | undefined): void {
		if (this.held.length === 0 || !first) return;

		const at = this.held.findIndex((m) => m.id === first.id);

		if (at >= 0) this.held = this.held.slice(0, at);
	}

	/** Resolves when the read that is under way is done. */
	ready(): Promise<void> {
		return this.inFlight;
	}

	/**
	 * The messages above the window: those of the branch read that come before `first`, the oldest non-system message the window holds,
	 * without any the window already has (an older page that was scrolled in, or the system prompt it holds apart).
	 */
	before(
		first: DatabaseMessage | undefined,
		window: readonly DatabaseMessage[] = []
	): DatabaseMessage[] {
		if (this.held.length === 0 || !first) return [];

		const at = this.held.findIndex((m) => m.id === first.id);
		const older = at < 0 ? this.held : this.held.slice(0, at);
		const have = new Set(window.map((m) => m.id));

		return older.filter((m) => !have.has(m.id));
	}
}
