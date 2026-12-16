'use strict';
// Google sign-in for the desktop app: Authorization Code + PKCE (S256) with a loopback redirect, the installed-app flow.
// The functions here are pure or take what they need as arguments, so they are tested without a browser or Google
// (test/google-oauth.test.js). What they never do: log a code, a verifier or a token.
//
// The Google client (id, and secret if its file had one) is the one the person uploaded in Settings > Connectors; the store
// keeps it. The app learns only the client id (over its paired request). The code is traded for tokens by the STORE
// (POST /api/google/exchange), so the client secret and the refresh token never reach this process.
const localPorts = require('../local-ports');
const crypto = require('node:crypto');
const http = require('node:http');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPES = {
	gmail: 'https://www.googleapis.com/auth/gmail.readonly',
	calendar: 'https://www.googleapis.com/auth/calendar.readonly',
	drive: 'https://www.googleapis.com/auth/drive.readonly',
	contacts: 'https://www.googleapis.com/auth/contacts.readonly',
	tasks: 'https://www.googleapis.com/auth/tasks.readonly',
	// Off by default; the only scope here that can change a person's data (sheets_update, after a native approval).
	sheets_edit: 'https://www.googleapis.com/auth/spreadsheets'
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

const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The page the person's browser shows after Google sends them back: a plain, centred card in light or dark to match their
 * system. `result` is { ok: true, email? } or { ok: false, reason? }. Everything shown is escaped.
 */
function resultPage(result) {
	const ok = result.ok === true;
	const title = ok ? 'You are connected' : 'The sign-in did not finish';
	const lead = ok
		? result.email
			? `Margin can now read ${escapeHtml(result.email)} (read-only).`
			: 'Margin can now read your Google account (read-only).'
		: escapeHtml(result.reason || 'Something went wrong.');
	const next = ok ? 'You can close this tab and go back to Margin.' : 'Go back to Margin and press Try again.';
	const icon = ok
		? '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
		: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Margin</title><style>
:root{color-scheme:light dark;--bg:#fafafa;--card:#fff;--fg:#111;--muted:#6b6b6b;--line:#e6e6e6;--ok:#1a7f4b;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#0d0d0d;--card:#1a1a1a;--fg:#f2f2f2;--muted:#9a9a9a;--line:#2c2c2c;--ok:#4cc38a;--bad:#ff6b61}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,system-ui,'Segoe UI',sans-serif}
main{width:min(92vw,26rem);padding:2.25rem 2rem;border:1px solid var(--line);border-radius:1.25rem;background:var(--card);text-align:center}
.badge{width:3.5rem;height:3.5rem;margin:0 auto 1.1rem;border-radius:50%;display:grid;place-items:center;color:${ok ? 'var(--ok)' : 'var(--bad)'};border:2px solid currentColor}
h1{margin:0 0 .5rem;font-size:1.35rem;font-weight:600}p{margin:.25rem 0;color:var(--muted)}.name{margin-top:1.75rem;font-size:.8rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
</style></head><body><main><div class="badge">${icon}</div><h1>${title}</h1><p>${lead}</p><p>${next}</p><div class="name">Margin</div></main></body></html>`;
}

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
		let held = null; // the browser's request, kept open until the exchange has a result
		let heldTimer = null;
		const answer = (result) => {
			clearTimeout(heldTimer);
			if (!held) return;
			const response = held;

			held = null;
			response.writeHead(result.ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
			response.end(resultPage(result));
		};
		const server = http.createServer((request, response) => {
			const url = new URL(request.url ?? '/', 'http://127.0.0.1');

			const hasAnswer = url.searchParams.has('state') || url.searchParams.has('code') || url.searchParams.has('error');

			if (settled || url.pathname !== '/' || !hasAnswer) {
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

			clearTimeout(timer);
			if (!ok) {
				held = response;
				answer({ ok: false, reason: error === 'access_denied' ? 'You did not allow access.' : 'That answer did not match this sign-in.' });
				server.close();
				server.closeAllConnections?.();
			} else {
				held = response; // the page waits for the result: connected as who, or why not
				heldTimer = setTimeout(() => answer({ ok: false, reason: 'Margin took too long to finish. Check Margin and try again.' }), 30_000);
				heldTimer.unref?.();
			}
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
		server.on('close', () => localPorts.clear('oauth'));
		server.listen(0, '127.0.0.1', () => {
			const bound = server.address();

			localPorts.set('oauth', typeof bound === 'object' && bound ? bound.port : 0); // one of Margin's own ports while the sign-in waits: no shell or browser may reach it (local-ports.js)
			resolveStart({
				redirectUri: `http://127.0.0.1:${server.address().port}/`,
				done,
				/** Tell the waiting browser tab how it ended (a connected account, or a reason), then close the server. */
				answer: (result) => {
					answer(result);
					server.close();
				},
				close: (reason = 'cancelled') => {
					settled = true;
					clearTimeout(timer);
					answer({ ok: false, reason });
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

		try {
			const account = await exchange(code, verifier, loopback.redirectUri);

			loopback.answer({ ok: true, email: account && account.email });

			return account;
		} catch (error) {
			loopback.answer({ ok: false, reason: String(error.message || error).split('\n')[0].slice(0, 200) });
			throw error;
		}
	} finally {
		loopback.close();
	}
}

module.exports = { resultPage, AUTH_URL, SCOPES, TIMEOUT_MS, base64url, buildAuthUrl, challengeOf, connectGoogle, makeState, makeVerifier, scopeList, startLoopback };
