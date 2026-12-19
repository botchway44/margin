/** The chat store's download routes as Models uses them (store/src/chatstore/downloads_routes.py, models_catalog_routes.py). The POSTs need the page token. */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { type CatalogSummary, type DownloadItem, parseCatalogSummary, parseDownloads } from '#lib/utils/models-downloads.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export type DownloadAction = 'cancel' | 'pause' | 'resume' | 'start' | 'start-embedding' | 'start-summary';

export async function getDownloads(signal?: AbortSignal): Promise<DownloadItem[]> {
	const response = await storeFetch(`${STORE_URL}/api/downloads/status`, { signal });

	if (!response.ok) throw await storeFailure(response);

	return parseDownloads(await response.json().catch(() => null));
}

/** The summary model's state, or null when the store has none (or an older store has no such route). */
export async function getCatalogSummary(signal?: AbortSignal): Promise<CatalogSummary | null> {
	const response = await storeFetch(`${STORE_URL}/api/models/catalog`, { signal });

	if (!response.ok) throw await storeFailure(response);

	return parseCatalogSummary(await response.json().catch(() => null));
}

/** One click on a download. The store refuses with a sentence (not enough room, a change under way...): the caller shows it. */
export async function sendDownload(action: DownloadAction, body: object, signal?: AbortSignal, retried = false): Promise<void> {
	const response = await storeFetch(`${STORE_URL}/api/downloads/${action}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get(signal) },
		method: 'POST',
		signal
	});

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store may have been restarted: one fresh token, one more try

		return sendDownload(action, body, signal, true);
	}

	if (!response.ok) throw await storeFailure(response);
}

/** Whether this page runs in the Margin app: only the app can open the chooser window. */
export function canGetModel(): boolean {
	return typeof window !== 'undefined' && window.desktop?.models?.openChooser !== undefined;
}

/** "Get another model": the Margin app opens its chooser in a window over this one. Answers the sentence to show when it could not, or null. */
export async function openGetModel(): Promise<string | null> {
	const open = typeof window === 'undefined' ? undefined : window.desktop?.models?.openChooser;

	if (!open) return 'Get a model from the Margin app.';

	try {
		const answer = await open({ reason: 'change' });

		return answer.ok === false ? 'Margin could not open the model chooser. Try again.' : null;
	} catch {
		return 'Margin could not open the model chooser. Try again.';
	}
}
