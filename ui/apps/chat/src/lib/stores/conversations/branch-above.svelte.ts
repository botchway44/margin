/**
 * The part of the open chat's current branch that lies ABOVE the window (C-243). The window holds the newest page (C-106); what counts the
 * chat (the Context tab, the compact button, a summary's size before) must see the whole branch, so the older messages are read once when a chat
 * opens or its branch changes, and joined to the window on demand. They are not drawn; only counted.
 */
import type { DatabaseMessage } from '#lib/types/database.js';

export class BranchAbove {
	/** The branch before the window, as read: it may overlap what an older page has since loaded (see `before`). */
	private held = $state<DatabaseMessage[]>([]);
	private generation = 0;
	private inFlight: Promise<void> = Promise.resolve();

	/** Forgets what was read (another chat, or the branch changed): an answer still coming is dropped. */
	clear(): void {
		this.generation++;
		this.held = [];
	}

	/** Reads the whole branch with `read` and keeps what lies before the first message of the window. Nothing is read when the chat is all in the window. */
	refresh(needed: boolean, read: () => Promise<DatabaseMessage[]>): Promise<void> {
		this.clear();

		if (!needed) return (this.inFlight = Promise.resolve());

		const generation = this.generation;

		this.inFlight = (async () => {
			try {
				const path = await read();

				if (generation === this.generation) this.held = path;
			} catch {
				// not counted above the window until the next change; the window still counts
			}
		})();

		return this.inFlight;
	}

	/** Resolves when the read that is under way is done. */
	ready(): Promise<void> {
		return this.inFlight;
	}

	/** The messages above the window: those of the branch read that come before `first`, the oldest message the window holds. */
	before(first: DatabaseMessage | undefined): DatabaseMessage[] {
		if (this.held.length === 0 || !first) return [];

		const at = this.held.findIndex((m) => m.id === first.id);

		return at < 0 ? this.held : this.held.slice(0, at);
	}
}
