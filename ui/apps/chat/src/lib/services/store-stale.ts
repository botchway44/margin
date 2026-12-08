/**
 * The chat store is its own process and keeps running after the app is quit, so it can be OLDER than the page talking to
 * it. Then a route the page uses does not exist there and the store answers "unknown action" or "bad request" for hours.
 * This turns that into one plain sentence and one question (Restart / Not now), asked once per session. The desktop app
 * does the restart (desktop/services/controller.js: it stops only a process it verified is the chat store).
 */
import { toast } from 'svelte-sonner';

export const NEWER_SERVICE_TEXT = 'This needs the newer background service. Restart it and try again.';

const BY_HAND = "Or run ./run.sh in Terminal, in the Margin folder.";

let knownStale = false;
let asked = false;

export function resetStoreStaleForTests(): void {
	knownStale = false;
	asked = false;
}

/** The desktop app's verdict on the store's build ('ok' | 'stale' | 'down'). */
export function noteStoreBuild(state: string): void {
	knownStale = state === 'stale';
}

/** Asks the desktop app for its verdict once (it has already asked the person; this only makes 400s explainable). */
export async function checkStoreBuild(): Promise<void> {
	const services = typeof window !== 'undefined' ? window.desktop?.services : undefined;

	if (!services) return;

	try {
		const result = await services.run('build');

		if (result.ok === true && typeof result.state === 'string') noteStoreBuild(result.state);
	} catch {
		// an app from before this check existed: nothing to learn
	}
}

async function restart(): Promise<void> {
	const services = window.desktop?.services;

	if (!services) return;

	const id = toast.loading('Restarting the background service…');

	try {
		const result = await services.run('restart', { name: 'store' });

		toast.dismiss(id);

		if (result.ok === true) {
			location.reload();

			return;
		}

		toast.error(`It did not restart: ${String(result.error ?? 'unknown reason')}.`, { description: BY_HAND, duration: Infinity });
	} catch (error) {
		toast.dismiss(id);
		toast.error(`It did not restart: ${error instanceof Error ? error.message : String(error)}.`, { description: BY_HAND, duration: Infinity });
	}
}

function ask(): void {
	if (asked) return;

	asked = true;
	const desktop = typeof window !== 'undefined' && window.desktop?.services !== undefined;

	toast.error("Margin's background service is older than this app.", {
		action: desktop ? { label: 'Restart', onClick: () => void restart() } : undefined,
		cancel: desktop ? { label: 'Not now', onClick: () => {} } : undefined,
		description: desktop ? 'It was started before the app was updated. Restarting takes a few seconds.' : BY_HAND,
		duration: Infinity
	});
}

/** The text to show for a failed store request: plain words when the store is the problem, else the original message. */
export function explainStoreError(status: number, message: string): string {
	const missing = status === 404 && /not found|unknown action/i.test(message);
	const stale = status === 400 && knownStale && /bad request/i.test(message);

	if (!missing && !stale) return message;

	ask();

	return NEWER_SERVICE_TEXT;
}
