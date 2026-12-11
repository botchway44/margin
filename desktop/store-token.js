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

module.exports = { pageToken, postWorkspace };
