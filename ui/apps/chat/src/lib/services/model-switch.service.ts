/** Changing the chat model: read how the last change ended (the store), close that notice (the store), and ask the Margin app to make the change (it restarts the model). */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { type ModelSwitchData, parseModelSwitch, switchProblem } from '#lib/utils/model-switch.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export async function getModelSwitch(signal?: AbortSignal): Promise<ModelSwitchData> {
	const response = await storeFetch(`${STORE_URL}/api/models`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const parsed = parseModelSwitch(await response.json().catch(() => null));

	if (!parsed) throw new Error('The chat store answered in a way this page could not read.');

	return parsed;
}

/** The person has seen how the change ended: Home stops showing it. */
export async function ackModelSwitch(signal?: AbortSignal, retried = false): Promise<void> {
	const response = await storeFetch(`${STORE_URL}/api/models/switch/ack`, {
		body: '{}',
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get(signal) },
		method: 'POST',
		signal
	});

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store may have been restarted: one fresh token, one more try

		return ackModelSwitch(signal, true);
	}

	if (!response.ok) throw await storeFailure(response);
}

/** Whether this page runs inside the Margin app: only the app can restart the model, so only it can change it. */
export function canSwitchModel(): boolean {
	return typeof window !== 'undefined' && window.desktop?.services !== undefined;
}

/**
 * Asks the Margin app to switch to this model. It restarts the chat model, so the window shows its loading screen and this page is replaced: an answer
 * only comes back when the change was refused or went back. Answers the sentence to show, or null (the change worked).
 */
export async function switchModel(id: string): Promise<string | null> {
	const services = typeof window === 'undefined' ? undefined : window.desktop?.services;

	if (!services) return 'Change the model from the Margin app.';

	return switchProblem(await services.run('switch-model', { id }));
}
