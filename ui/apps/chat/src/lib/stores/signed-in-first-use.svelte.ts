/**
 * "Allow for this chat" on the card "Use your signed-in browser?": for the rest of that chat, a page open in the person's signed-in browser that runs on Always allow
 * is not asked about again. Memory only: never written to settings or files, gone when the person goes to another chat or a new one, when the chat is deleted, when the
 * window closes or reloads, and when the "Acting as you" level changes (each grant keeps the level's epoch it was given under). Keyed by the chat that MADE the call (the
 * calling chat), never the chat on screen. It never changes a saved level, and Blocked is decided before this is ever read. Also holds the latest message the person
 * sent in each chat, so the skip rule ("open it in my browser") reads their words and never a tool's output.
 */
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

class SignedInFirstUse {
	private chats = new SvelteMap<string, number>();
	private said = new Map<string, string>();

	allow(chat: string, epoch: number): void {
		this.chats.set(chat, epoch);
	}

	allowed(chat: string | null, epoch: number): boolean {
		return chat !== null && this.chats.get(chat) === epoch;
	}

	/** The chat is gone (deleted, or its session cleared): nothing of it is kept. */
	forget(chat: string): void {
		this.chats.delete(chat);
		this.said.delete(chat);
	}

	/** The person is now on `activeChat` (null: the new-chat screen): every other chat's grant ends. */
	keepOnly(activeChat: string | null): void {
		for (const chat of [...this.chats.keys()]) if (chat !== activeChat) this.chats.delete(chat);
	}

	/** The person's latest message in this chat (what they typed, at the start of the run). */
	noteUser(chat: string, text: string): void {
		this.said.set(chat, text);
	}

	/** The person turned it off again, or the chat ended. */
	revoke(chat: string): void {
		this.chats.delete(chat);
	}

	userText(chat: string): string {
		return this.said.get(chat) ?? '';
	}

	/** Ends every other chat's grant each time the chat on screen changes. Returns the stop function. */
	watch(active: () => string | null): () => void {
		return $effect.root(() => {
			$effect(() => {
				const now = active();

				untrack(() => this.keepOnly(now));
			});
		});
	}
}

export const signedInFirstUse = new SignedInFirstUse();
