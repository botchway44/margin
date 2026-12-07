'use strict';
// The desktop side of "Connect Google" (the page reaches it through window.desktop.google, see preload.js and main.js).
// Actions: connect { scopes: ['gmail', 'calendar'], loginHint? } and status. It only asks the store (which keeps the Google client
// and every token); the pairing token it sends is the signed-in bridge's (schedule/bridge.js), so the store knows the request
// comes from this app and not from a web page.
const { connectGoogle } = require('./oauth.js');

function createGoogleController({ storeUrl, token, openUrl, fetchImpl = fetch, authUrl, timeoutMs, onLog = () => {} }) {
	let connecting = false;

	const ask = async (method, route, body) => {
		const response = await fetchImpl(`${storeUrl}${route}`, {
			method,
			headers: { ...(body ? { 'content-type': 'application/json' } : {}), 'x-bridge-token': token() },
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(20_000)
		});
		const data = await response.json().catch(() => ({}));

		if (!response.ok) throw new Error(data.error || `the store said ${response.status}`);

		return data;
	};

	/** The store knows the app's token only after the bridge said hello, which can lag a moment after a store restart. */
	const askPaired = async (method, route, body) => {
		try {
			return await ask(method, route, body);
		} catch (error) {
			if (!/bridge token/.test(String(error.message))) throw error;
			await new Promise((resolve) => setTimeout(resolve, 3500));

			return ask(method, route, body);
		}
	};

	async function status() {
		const info = await askPaired('GET', '/api/google/client');

		return { ok: true, configured: info.configured === true, connecting };
	}

	async function connect({ scopes, loginHint } = {}) {
		if (connecting) return { ok: false, error: 'A sign-in is already open in your browser.' };
		connecting = true;
		try {
			const info = await askPaired('GET', '/api/google/client');

			if (!info.configured || !info.clientId) return { ok: false, error: 'Upload your Google client file first.' };
			if (!Array.isArray(scopes)) return { ok: false, error: 'Tick at least one permission first.' };
			const account = await connectGoogle({
				clientId: info.clientId,
				scopes,
				loginHint: typeof loginHint === 'string' && loginHint ? loginHint : undefined,
				openUrl,
				authUrl,
				timeoutMs,
				exchange: async (code, verifier, redirectUri) => (await askPaired('POST', '/api/google/exchange', { code, verifier, redirect_uri: redirectUri })).account
			});

			return { ok: true, account };
		} catch (error) {
			onLog(`google: ${String(error.message || error).split('\n')[0].slice(0, 200)}`);

			return { ok: false, error: String(error.message || error).split('\n')[0].slice(0, 300) };
		} finally {
			connecting = false;
		}
	}

	function run(action, args = {}) {
		if (action === 'connect') return connect(args);
		if (action === 'status') return status().catch((error) => ({ ok: false, error: String(error.message || error) }));

		return Promise.resolve({ ok: false, error: `unknown action ${action}` });
	}

	return { run, connect, status };
}

module.exports = { createGoogleController };
