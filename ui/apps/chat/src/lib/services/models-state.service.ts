/**
 * Is there a chat model Margin can use at all? The store decides (GET /api/models/state, store/src/chatstore/models_state.py) from the files on this Mac
 * and the model's own health; this page never guesses it from a failed request.
 *
 *   ok, loading        nothing to say
 *   no-model           no model file anywhere, none was ever set up
 *   missing-file       the model file Margin used is gone
 *   failing            alive but every request fails (Home's own line and Restart say so)
 *   down               nothing answers. The page asks for a new model ONLY when the desktop app says its watchdog gave up on a model the person wants running:
 *                      the store's own retry countdown also runs for a model the person stopped on purpose, so it never decides this
 */
import { STORE_URL } from './remote-db';

export type ModelsStateName = 'ok' | 'loading' | 'no-model' | 'missing-file' | 'failing' | 'down';

export interface ModelsState {
	state: ModelsStateName;
	/** the store's plain sentence for the notice; '' when there is nothing to say */
	words: string;
	gaveUp: boolean;
}

const NAMES: readonly ModelsStateName[] = ['ok', 'loading', 'no-model', 'missing-file', 'failing', 'down'];

const isName = (value: string): value is ModelsStateName => NAMES.some((name) => name === value);

/** The store's body read safely; null when it is not that shape (an older store has no such route). */
export function parseModelsState(body: { state?: string; words?: string; gaveUp?: boolean } | null): ModelsState | null {
	if (!body || typeof body.state !== 'string' || !isName(body.state)) return null;

	return { gaveUp: body.gaveUp === true, state: body.state, words: typeof body.words === 'string' ? body.words : '' };
}

export async function getModelsState(): Promise<ModelsState | null> {
	try {
		const response = await fetch(`${STORE_URL}/api/models/state`, { signal: AbortSignal.timeout(4000) });

		return response.ok ? parseModelsState(await response.json()) : null;
	} catch {
		return null;
	}
}

/** Why the chooser is opened: what the main process logs and what the notice's words say. */
export type ChooserReason = 'no-model' | 'missing-file' | 'down';

/** The state that asks the person to set up a model, or null: only when no model can run, never for a model that is merely loading, being retried or stopped on purpose.
 * `desktopGaveUp`: the desktop app's watchdog stopped restarting the model AND the person has not stopped it (window.desktop.models.gaveUp). */
export function setupReason(state: ModelsState | null, desktopGaveUp = false): ChooserReason | null {
	if (!state) return null;

	if (state.state === 'no-model' || state.state === 'missing-file') return state.state;

	return state.state === 'down' && desktopGaveUp ? 'down' : null;
}

/** Did the desktop watchdog give up on a model the person wants running? false in a browser (no desktop app), and false when it cannot answer. */
export async function askDesktopGaveUp(): Promise<boolean> {
	const ask = typeof window === 'undefined' ? undefined : window.desktop?.models?.gaveUp;

	if (!ask) return false;

	try {
		return (await ask()).gaveUp === true;
	} catch {
		return false;
	}
}

export type OpenChooser = (args: { reason: ChooserReason }) => Promise<{ ok?: boolean; error?: string }>;

/** The desktop app's chooser opener, or undefined in a browser (a page at :8123 has no desktop to open it). */
export function chooserOpener(): OpenChooser | undefined {
	return typeof window === 'undefined' ? undefined : window.desktop?.models?.openChooser;
}
