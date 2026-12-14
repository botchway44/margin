/**
 * The selected things (docs/plans/select-and-ask.md 3.1): per chat, in memory for the session, like drafts. Leaving a chat and coming back, or Back, keeps
 * them; quitting drops them (owner question Q4). `__new_chat__` holds the ones asked before a chat exists. The lists are decided by utils/ask/list.ts; this
 * store only keeps them and hands them to Send as the extras a message stores. Nothing here reads a quote aloud or logs one.
 */
import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
import type { DatabaseMessageExtraSelection, AskItem, AskSource } from '#lib/types/index.ts';
import { extraOfItem } from '#lib/services/ask-parts.ts';
import { type AddResult, addItem, moveItem, removeItem, setComment } from '#lib/utils/ask/list.ts';

class AskStore {
	private lists = $state<Record<string, AskItem[]>>({});

	/** the card just added: its comment opens by itself (3.4) until `settle` */
	justAdded = $state<{ id: string; key: string } | null>(null);
	/** the card whose detail (words, picture, comment) is open */
	opened = $state<string | null>(null);
	/** the card the pointer is on, so its marker lights */
	hovered = $state<string | null>(null);
	/** what a screen reader is told (a polite live region) */
	announcement = $state('');

	items(key: string): AskItem[] {
		return this.lists[key] ?? [];
	}

	count(key: string): number {
		return this.items(key).length;
	}

	private set(key: string, items: AskItem[]): void {
		if (items.length === 0) delete this.lists[key];
		else this.lists[key] = items;
	}

	add(key: string, item: AskItem): AddResult {
		const result = addItem(this.items(key), item);

		if (!result.ok) return result;

		this.set(key, result.items);
		this.justAdded = { id: item.id, key };
		this.announcement = `Added selected thing ${result.items.length}`;

		return result;
	}

	remove(key: string, id: string): void {
		this.set(key, removeItem(this.items(key), id));

		if (this.opened === id) this.opened = null;

		this.announcement = 'Removed';
	}

	move(key: string, id: string, to: number): void {
		this.set(key, moveItem(this.items(key), id, to));
	}

	setComment(key: string, id: string, comment: string): void {
		this.set(key, setComment(this.items(key), id, comment));
	}

	/** Remove all: returns what was removed, for Undo. */
	clear(key: string): AskItem[] {
		const gone = this.items(key);

		this.set(key, []);
		this.announcement = 'Removed all';

		return gone;
	}

	/** Undo of Remove all: what was removed comes back first, and what was added since stays after it. */
	restore(key: string, items: AskItem[]): void {
		const have = new Set(items.map((i) => i.id));

		this.set(key, [...items, ...this.items(key).filter((i) => !have.has(i.id))].slice(0, ASK_LIMITS.MAX_ITEMS));
	}

	/** Undo of one removal: it goes back to the place it had (or the end when the list is shorter now). */
	restoreOne(key: string, item: AskItem, at: number): void {
		const now = this.items(key).filter((i) => i.id !== item.id);

		if (now.length >= ASK_LIMITS.MAX_ITEMS) return;

		now.splice(Math.min(at, now.length), 0, item);
		this.set(key, now);
	}

	settle(): void {
		this.justAdded = null;
	}

	/**
	 * Send: the things as the extras a message keeps, in order, and the list is empty. `currentVersion` says what a file is now (`${modified}:${size}`,
	 * undefined when it cannot be told); a file that is no longer as it was selected is marked `changed`, and its words are still sent as selected.
	 */
	consumeAsExtras(
		key: string,
		currentVersion: (source: AskSource) => string | undefined
	): DatabaseMessageExtraSelection[] {
		const items = this.items(key).map((item) => {
			const now = item.source.version ? currentVersion(item.source) : undefined;

			return now !== undefined && now !== item.source.version ? { ...item, changed: true } : item;
		});

		this.set(key, []);

		return items.map(extraOfItem);
	}

	reset(): void {
		this.lists = {};
		this.justAdded = null;
		this.opened = null;
		this.hovered = null;
		this.announcement = '';
	}
}

export const askStore = new AskStore();
