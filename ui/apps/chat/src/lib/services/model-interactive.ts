/**
 * Tells the chat store the person is using the model (POST /api/model/interactive, store/model_gate.py). The store then
 * holds background steps (jobs, Catch me up, page summaries) and closes the one in flight, so the person's own turn
 * starts at once. Best effort: an old or stopped store changes nothing for the person, so there is no error to show.
 */
import { STORE_URL } from './remote-db';

/** Typing repeats the call this often. The store waits 20 s of quiet before background work starts again. */
export const INTERACTIVE_REPEAT_MS = 5000;

let lastSent: number | null = null;

/** Call on a keystroke (throttled) or with `force` when a message is sent. */
export function signalInteractive(now: number = Date.now(), force = false): void {
	if (!force && lastSent !== null && now - lastSent < INTERACTIVE_REPEAT_MS) return;

	lastSent = now;
	fetch(`${STORE_URL}/api/model/interactive`, {
		body: '{}',
		headers: { 'content-type': 'application/json' },
		method: 'POST',
		signal: AbortSignal.timeout(3000)
	}).catch(() => undefined);
}

export function resetInteractiveForTests(): void {
	lastSent = null;
}
