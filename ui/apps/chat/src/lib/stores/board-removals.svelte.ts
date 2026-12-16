/**
 * "Allow removals in this chat" on the whiteboard's removal card: for the rest of that chat, the model's calls that ask at board_remove's level (removing shapes, changing the
 * person's own shapes) run without a card. Memory only: never written to settings or files, gone when the person goes to another chat or a new one, when the chat is deleted
 * and when the window closes or reloads. Keyed by the chat that MADE the call (the calling chat), never the chat on screen. It never changes the Connectors level, and Blocked is
 * decided before this is ever read (services/board-gate.ts).
 */
import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';

class BoardRemovals {
	private chats = new SvelteSet<string>();

	allowed(chat: string | null): boolean {
		return chat !== null && this.chats.has(chat);
	}

	allow(chat: string): void {
		this.chats.add(chat);
	}

	/** The person turned it off again, or the chat ended. */
	revoke(chat: string): void {
		this.chats.delete(chat);
	}

	/** Ends every other chat's grant each time the chat on screen changes (`active` reads it). Returns the stop function. */
	watch(active: () => string | null): () => void {
		return $effect.root(() => {
			$effect(() => {
				const now = active();

				untrack(() => this.keepOnly(now)); // only a change of the chat on screen ends a grant, never a grant being given
			});
		});
	}

	/** The person is now on `activeChat` (null: the new-chat screen): every other chat's grant ends. */
	keepOnly(activeChat: string | null): void {
		for (const chat of [...this.chats]) if (chat !== activeChat) this.chats.delete(chat);
	}
}

export const boardRemovals = new BoardRemovals();
