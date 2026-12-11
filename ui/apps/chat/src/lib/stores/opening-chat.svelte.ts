/**
 * Whether a chat is being opened right now (its messages are on their way from the store). The chat page sets it; the chat screen
 * shows message skeletons meanwhile instead of the previous chat's messages or a blank page, and after 15 s an error with Retry.
 */
class OpeningChat {
	/** reading it threw (not "it does not exist": that has its own message and a redirect) */
	failed = $state(false);
	/** a chat is being read from the store */
	pending = $state(false);
	private attempt = 0;
	private retryFn: (() => Promise<void>) | undefined;

	/** Starts an attempt and returns its number: a slow earlier attempt that answers later must not end a newer one. */
	begin(retry: () => Promise<void>): number {
		this.retryFn = retry;
		this.failed = false;
		this.pending = true;
		this.attempt += 1;

		return this.attempt;
	}

	/** Ends the attempt `n` (ignored when a newer one has started); `end()` without a number ends whatever is pending (the page is gone). */
	end(n?: number, failed = false): void {
		if (n !== undefined && n !== this.attempt) return;

		this.failed = failed;
		this.pending = false;
	}

	retry(): Promise<void> {
		return this.retryFn?.() ?? Promise.resolve();
	}
}

export const openingChat = new OpeningChat();
