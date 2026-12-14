'use strict';
// POST /api/workspace needs the store's page token (C-265): the app asks for it the way the app's page does (the store gives it only to the app's own origin).

async function pageToken(fetchFn, storeUrl, uiUrl) {
	const r = await fetchFn(`${storeUrl}/api/ui-token`, { headers: { Origin: new URL(uiUrl).origin, 'Sec-Fetch-Site': 'same-origin' }, signal: AbortSignal.timeout(2000) });
	const body = await r.json();

	if (!r.ok || typeof body.token !== 'string') throw new Error(body.error || `store said ${r.status}`);

	return body.token;
}

/** The store's answer to "open this folder" (null clears it), sent with the page token. */
async function postWorkspace(fetchFn, storeUrl, uiUrl, folder) {
	return fetchFn(`${storeUrl}/api/workspace`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-margin-ui': await pageToken(fetchFn, storeUrl, uiUrl) },
		body: JSON.stringify({ path: folder })
	});
}

/** One of the download controls (start, pause, resume, cancel, skip, use-file): the store's answer, always with the page token. The first-run PAGE never holds the token: this runs in the main process. */
async function postDownloads(fetchFn, storeUrl, uiUrl, action, body = {}) {
	return fetchFn(`${storeUrl}/api/downloads/${action}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-margin-ui': await pageToken(fetchFn, storeUrl, uiUrl) },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(15000)
	});
}

/**
 * Asks the store to move a download the app browser saved (browser/downloads.js) into its chat's work/downloads (no chat: the app's own folder). The answer is the store's:
 * {ok, path, name, size, type, host, notOpened, ...} or {ok: false, refused}. The page token is fetched here, in the main process.
 */
async function postBrowserDownload(fetchFn, storeUrl, uiUrl, chat, body) {
	const where = chat ? `/api/chats/${encodeURIComponent(chat)}/browser-downloads` : '/api/browser-downloads';
	const r = await fetchFn(`${storeUrl}${where}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-margin-ui': await pageToken(fetchFn, storeUrl, uiUrl) },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(60000)
	});
	const answer = await r.json().catch(() => ({}));

	if (!r.ok) throw new Error(answer.error || `store said ${r.status}`);

	return answer;
}

module.exports = { pageToken, postWorkspace, postDownloads, postBrowserDownload };
