import { toast } from 'svelte-sonner';

/**
 * Per chat: bumped when its board opens and when a save succeeds (the open board's autosave, or the model's write to the saved file). A "Try again" from a save that failed
 * before that is stale and does nothing (it would write older work over newer).
 */
const generation: Record<string, number> = {};
const retryToasts: Record<string, string | number> = {};

export const generationOf = (chat: string): number => generation[chat] ?? 0;

export function settle(chat: string): void {
	generation[chat] = generationOf(chat) + 1;

	const old = retryToasts[chat];

	if (old !== undefined) toast.dismiss(old);

	delete retryToasts[chat];
}

/** A save of this chat's board failed and the person was offered "Try again" (nothing newer has been saved since). */
export const pendingRetry = (chat: string): boolean => retryToasts[chat] !== undefined;

export function rememberRetry(chat: string, id: string | number): void {
	retryToasts[chat] = id;
}
