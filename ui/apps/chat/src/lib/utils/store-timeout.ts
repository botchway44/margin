/** A page load that waits on the chat store gives up after this long, so it shows its error with a Retry instead of a skeleton for ever. */
export const LOAD_TIMEOUT_MS = 15000;

/** The caller's signal if it has one; else a timeout for a read (GET); a write (POST) may run long, so it gets none. */
export function signalFor(method: 'GET' | 'POST', signal: AbortSignal | undefined): AbortSignal | undefined {
	if (signal) return signal;

	return method === 'GET' ? AbortSignal.timeout(LOAD_TIMEOUT_MS) : undefined;
}
