/** A call to the store carrying the page token (`x-margin-ui`); the routes that reach a person's own files (attached folders, dropped files) answer only these. */
import { STORE_URL } from './remote-db';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

/** A call carrying the page token; a store that was restarted answers 403 to the old one, so the token is asked for again, once. */
export async function tokenFetch(url: string, signal: AbortSignal): Promise<Response> {
	const call = async () =>
		fetch(url, { headers: { [UI_TOKEN_HEADER]: await uiToken.get(signal) }, signal });
	const first = await call();

	if (first.status !== 403) return first;

	uiToken.reset();

	return call();
}
