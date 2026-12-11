// The store's page token, asked for the way the app's page asks (the store gives it only to the app's own origin). Takes the throwaway stack's
// addresses from the caller (STORE / UI of helpers/stack*.mjs): this file never names a port.
export async function fetchPageToken(store, ui) {
	const r = await fetch(`${store}/api/ui-token`, { headers: { Origin: new URL(ui).origin, 'Sec-Fetch-Site': 'same-origin' } });
	const body = await r.json();

	if (!r.ok || typeof body.token !== 'string') throw new Error(`the store would not give the page token (${r.status})`);

	return body.token;
}
