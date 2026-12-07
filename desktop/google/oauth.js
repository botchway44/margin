'use strict';
// Google sign-in for the desktop app: Authorization Code + PKCE (S256) with a loopback redirect, the installed-app flow.
// The functions here are pure or take what they need as arguments, so they are tested without a browser or Google
// (test/google-oauth.test.js). What they never do: log a code, a verifier or a token.
//
// The Google client (id, and secret if its file had one) is the one the person uploaded in Settings > Connectors; the store
// keeps it. The app learns only the client id (over its paired request). The code is traded for tokens by the STORE
// (POST /api/google/exchange), so the client secret and the refresh token never reach this process.
const crypto = require('node:crypto');
const http = require('node:http');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPES = {
	gmail: 'https://www.googleapis.com/auth/gmail.readonly',
	calendar: 'https://www.googleapis.com/auth/calendar.readonly',
	drive: 'https://www.googleapis.com/auth/drive.readonly',
	contacts: 'https://www.googleapis.com/auth/contacts.readonly',
	tasks: 'https://www.googleapis.com/auth/tasks.readonly'
};
const TIMEOUT_MS = 5 * 60 * 1000;

const base64url = (buffer) => Buffer.from(buffer).toString('base64url');

/** A fresh PKCE code verifier: 43 characters of base64url (RFC 7636 section 4.1). */
const makeVerifier = () => base64url(crypto.randomBytes(32));

/** S256: BASE64URL(SHA256(verifier)) (RFC 7636 section 4.2). */
const challengeOf = (verifier) => base64url(crypto.createHash('sha256').update(verifier, 'ascii').digest());

const makeState = () => base64url(crypto.randomBytes(24));

/** The scope list for the consent page: always `openid email` (to learn which account signed in), plus each ticked permission. */
function scopeList(names) {
	const wanted = [...new Set(names)].filter((name) => Object.hasOwn(SCOPES, name));

	if (wanted.length === 0) throw new Error('Tick at least one permission (Gmail, Calendar, Drive, Contacts or Tasks) before connecting.');

	return ['openid', 'email', ...wanted.map((name) => SCOPES[name])];
}

function buildAuthUrl({ clientId, redirectUri, scopes, state, challenge, loginHint, authUrl = AUTH_URL }) {
	const url = new URL(authUrl);
	const params = {
		client_id: clientId,
		redirect_uri: redirectUri,
		response_type: 'code',
		scope: scopeList(scopes).join(' '),
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		access_type: 'offline', // so Google issues a refresh token
		prompt: 'select_account consent', // always ask WHICH account (so a second one can be added) and issue a refresh token every time
		include_granted_scopes: 'false'
	};

	if (loginHint) params.login_hint = loginHint;
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

	return url.toString();
}

const PAGE = (text) => `<!doctype html><meta charset="utf-8"><title>Margin</title><body style="font:16px system-ui;margin:3rem"><p>${text}</p>`;

/**
 * A short-lived server on 127.0.0.1 (random port) that accepts exactly one redirect from Google: it checks `state`, answers,
 * and closes. `done` resolves with the code, or rejects (wrong state, Google's error, or the timeout).
 */
function startLoopback({ state, timeoutMs = TIMEOUT_MS }) {
	return new Promise((resolveStart, rejectStart) => {
		let finish;
		let fail;
		const done = new Promise((resolve, reject) => {
			finish = resolve;
			fail = reject;
		});

		done.catch(() => {}); // the caller awaits it; this stops an early failure from being reported as unhandled
		let settled = false;
		const server = http.createServer((request, response) => {
			const url = new URL(request.url ?? '/', 'http://127.0.0.1');

			if (settled || url.pathname !== '/') {
				response.writeHead(404, { 'content-type': 'text/plain' }).end('not found');

				return; // a favicon or a second request: not the redirect, and never a second chance
			}
			settled = true;
			const got = Buffer.from(url.searchParams.get('state') ?? '');
			const want = Buffer.from(state);
			const stateOk = got.length === want.length && crypto.timingSafeEqual(got, want);
			const code = url.searchParams.get('code');
			const error = url.searchParams.get('error');
			const ok = stateOk && !error && code;

			response.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
			response.end(PAGE(ok ? 'Done. You can close this tab and go back to Margin.' : 'That did not work. Go back to Margin and try Connect again.'));
			server.close();
			server.closeAllConnections?.();
			clearTimeout(timer);
			if (!stateOk) fail(new Error('The sign-in answer did not match this request, so it was ignored.'));
			else if (error) fail(new Error(error === 'access_denied' ? 'You did not allow access.' : `Google said: ${error}`));
			else if (!code) fail(new Error('Google sent no code.'));
			else finish(code);
		});
		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			server.close();
			server.closeAllConnections?.();
			fail(new Error('The sign-in was not finished within 5 minutes.'));
		}, timeoutMs);

		timer.unref?.();
		server.on('error', (error) => {
			clearTimeout(timer);
			rejectStart(error);
		});
		server.listen(0, '127.0.0.1', () => {
			resolveStart({
				redirectUri: `http://127.0.0.1:${server.address().port}/`,
				done,
				close: (reason = 'cancelled') => {
					settled = true;
					clearTimeout(timer);
					server.close();
					server.closeAllConnections?.();
					fail(new Error(reason));
				}
			});
		});
	});
}

/**
 * The whole sign-in. `clientId` comes from the store, `openUrl` opens the person's own browser, `exchange(code, verifier, redirectUri)`
 * asks the store to finish it (and returns { email, scopes }).
 * `onPending({ url, cancel })` is called once the consent address exists; `cancel()` closes the loopback and rejects with 'Sign-in cancelled.'. Nothing secret is returned or logged.
 */
async function connectGoogle({ clientId, scopes, loginHint, openUrl, exchange, authUrl, timeoutMs, onPending }) {
	if (!clientId) throw new Error('Upload your Google client file first (Settings > Connectors).');
	const verifier = makeVerifier();
	const state = makeState();
	const loopback = await startLoopback({ state, timeoutMs });

	try {
		const url = buildAuthUrl({ clientId, redirectUri: loopback.redirectUri, scopes, state, challenge: challengeOf(verifier), loginHint, authUrl });

		// the caller learns the address (and a way to cancel) before the browser opens, so the page can offer both
		onPending?.({ url, cancel: () => loopback.close('Sign-in cancelled.') });
		await openUrl(url);
		const code = await loopback.done;

		return await exchange(code, verifier, loopback.redirectUri);
	} finally {
		loopback.close();
	}
}

module.exports = { AUTH_URL, SCOPES, TIMEOUT_MS, base64url, buildAuthUrl, challengeOf, connectGoogle, makeState, makeVerifier, scopeList, startLoopback };
