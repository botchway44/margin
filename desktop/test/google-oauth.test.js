'use strict';
// Google sign-in: PKCE (RFC 7636 vector), the consent URL, the one-shot loopback server, the approval text and fingerprint for a
// job's Google accounts, and the controller. No browser, no Google (the end-to-end check with a fake Google is google-local-check).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { buildAuthUrl, challengeOf, connectGoogle, makeState, makeVerifier, scopeList, startLoopback } = require('../google/oauth');
const { createGoogleController } = require('../google/controller');
const { createScheduleController, fingerprintOf } = require('../schedule/controller');

const CLIENT = 'fake-123.apps.googleusercontent.com';

test('the PKCE challenge is correct (the RFC 7636 appendix B example)', () => {
	assert.equal(challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('verifiers and states are long, url-safe and different every time', () => {
	const a = makeVerifier();

	assert.match(a, /^[A-Za-z0-9_-]{43,128}$/);
	assert.notEqual(a, makeVerifier());
	assert.match(makeState(), /^[A-Za-z0-9_-]{32,}$/);
	assert.notEqual(makeState(), makeState());
});

test('the consent URL has every required parameter and only the ticked scopes', () => {
	const url = new URL(buildAuthUrl({ clientId: CLIENT, redirectUri: 'http://127.0.0.1:5555/', scopes: ['gmail'], state: 'st', challenge: 'ch', loginHint: 'a@x.com' }));
	const q = Object.fromEntries(url.searchParams);

	assert.equal(`${url.origin}${url.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
	assert.deepEqual(q, {
		client_id: CLIENT, redirect_uri: 'http://127.0.0.1:5555/', response_type: 'code', state: 'st', code_challenge: 'ch', code_challenge_method: 'S256',
		access_type: 'offline', prompt: 'select_account consent', include_granted_scopes: 'false', login_hint: 'a@x.com',
		scope: 'openid email https://www.googleapis.com/auth/gmail.readonly'
	});
	assert.equal(new URL(buildAuthUrl({ clientId: CLIENT, redirectUri: 'http://127.0.0.1:1/', scopes: ['calendar', 'gmail'], state: 's', challenge: 'c' })).searchParams.has('login_hint'), false);
	assert.deepEqual(scopeList(['gmail', 'calendar', 'drive', 'contacts', 'tasks', 'evil']), ['openid', 'email', ...['gmail', 'calendar', 'drive', 'contacts', 'tasks'].map((n) => `https://www.googleapis.com/auth/${n}.readonly`)]);
	assert.deepEqual(scopeList(['sheets_edit']), ['openid', 'email', 'https://www.googleapis.com/auth/spreadsheets']); // the one edit scope, only when asked for by name
	assert.deepEqual(scopeList(['calendar']), ['openid', 'email', 'https://www.googleapis.com/auth/calendar.readonly']);
	assert.throws(() => scopeList([]), /at least one permission/);
	assert.throws(() => scopeList(['drive.file', 'https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/drive']), /at least one permission/); // nothing outside the five read-only and the one edit scope scopes
});

test('the loopback server answers one request with the right state, then closes', async () => {
	const server = await startLoopback({ state: 'good-state' });

	assert.match(server.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/$/);
	assert.equal((await fetch(`${server.redirectUri}favicon.ico`)).status, 404); // not the redirect: ignored, still waiting
	const pending = fetch(`${server.redirectUri}?code=the-code&state=good-state`); // the page waits for the result

	assert.equal(await server.done, 'the-code');
	server.answer({ ok: true, email: 'me@x.com' });
	const reply = await pending;

	assert.equal(reply.status, 200);
	assert.match(await reply.text(), /You are connected[\s\S]*me@x\.com/);
	await assert.rejects(fetch(`${server.redirectUri}?code=again&state=good-state`), /fetch failed/); // closed
});

test('the page says why when the exchange fails, and escapes everything it shows', async () => {
	const server = await startLoopback({ state: 's' });
	const pending = fetch(`${server.redirectUri}?code=c&state=s`);

	await server.done;
	server.answer({ ok: false, reason: '<img src=x onerror=alert(1)> Google did not accept the sign-in' });
	const reply = await pending;
	const html = await reply.text();

	assert.equal(reply.status, 400);
	assert.match(html, /did not finish/);
	assert.ok(!html.includes('<img src=x'), 'the reason is escaped');
	assert.match(html, /&lt;img src=x/);
});

test('connectGoogle shows the person the account that was connected (or why not) on the waiting tab', async () => {
	let tab;
	const ok = await connectGoogle({
		clientId: CLIENT, scopes: ['gmail'],
		openUrl: async (url) => { const q = Object.fromEntries(new URL(url).searchParams); tab = fetch(`${q.redirect_uri}?code=c&state=${q.state}`); },
		exchange: async () => ({ email: 'ann@x.com', scopes: ['gmail'] })
	});

	assert.equal(ok.email, 'ann@x.com');
	assert.match(await (await tab).text(), /ann@x\.com/);
	await assert.rejects(connectGoogle({
		clientId: CLIENT, scopes: ['gmail'],
		openUrl: async (url) => { const q = Object.fromEntries(new URL(url).searchParams); tab = fetch(`${q.redirect_uri}?code=c&state=${q.state}`); },
		exchange: async () => { throw new Error('Google did not accept the sign-in (invalid_grant)'); }
	}), /invalid_grant/);
	assert.match(await (await tab).text(), /invalid_grant/);
});

test('a wrong state is refused and also closes the server (no second chance for a forged redirect)', async () => {
	const server = await startLoopback({ state: 'good-state' });
	const reply = await fetch(`${server.redirectUri}?code=evil&state=other`);

	assert.equal(reply.status, 400);
	await assert.rejects(server.done, /did not match/);
	await assert.rejects(fetch(`${server.redirectUri}?code=x&state=good-state`), /fetch failed/);
});

test('Google saying no, and a missing code, are errors; a quiet browser times out', async () => {
	const denied = await startLoopback({ state: 's' });

	await fetch(`${denied.redirectUri}?error=access_denied&state=s`);
	await assert.rejects(denied.done, /did not allow/);
	const slow = await startLoopback({ state: 's', timeoutMs: 50 });

	await assert.rejects(slow.done, /within 5 minutes/);
	await assert.rejects(fetch(slow.redirectUri), /fetch failed/);
});

test('connectGoogle: opens the consent URL, follows the redirect, hands the store the code and the verifier (which matches the challenge)', async () => {
	let exchanged;
	const account = await connectGoogle({
		clientId: CLIENT,
		scopes: ['gmail', 'calendar'],
		openUrl: async (url) => {
			const q = Object.fromEntries(new URL(url).searchParams);

			// the scripted "browser": the person agrees, and Google redirects back
			setTimeout(() => void fetch(`${q.redirect_uri}?code=abc&state=${q.state}`), 10);
			connectGoogle.seen = q;
		},
		exchange: async (code, verifier, redirectUri) => {
			exchanged = { code, verifier, redirectUri };

			return { email: 'a@x.com', scopes: ['gmail', 'calendar'] };
		}
	});

	assert.deepEqual(account, { email: 'a@x.com', scopes: ['gmail', 'calendar'] });
	assert.equal(exchanged.code, 'abc');
	assert.equal(challengeOf(exchanged.verifier), connectGoogle.seen.code_challenge);
	assert.equal(exchanged.redirectUri, connectGoogle.seen.redirect_uri);
	await assert.rejects(connectGoogle({ clientId: '', scopes: ['gmail'], openUrl() {}, exchange() {} }), /Upload your Google client file/);
});

test('the controller needs the uploaded client, asks the store with the pairing token, and never sees a secret', async () => {
	const calls = [];
	const fetchImpl = async (url, init) => {
		calls.push({ url: String(url), method: init.method, token: init.headers['x-bridge-token'], body: init.body && JSON.parse(init.body) });
		if (String(url).endsWith('/api/google/client')) return Response.json(calls.length < 3 ? { configured: false } : { configured: true, projectId: 'p', clientIdTail: 'x', clientId: CLIENT });
		if (String(url).endsWith('/api/google/exchange')) return Response.json({ account: { email: 'a@x.com', scopes: ['gmail'] } });

		return Response.json({ error: 'no' }, { status: 404 });
	};
	const controller = createGoogleController({
		storeUrl: 'http://store.test', token: () => 'tok', fetchImpl,
		openUrl: async (url) => { const q = Object.fromEntries(new URL(url).searchParams); setTimeout(() => void fetch(`${q.redirect_uri}?code=c1&state=${q.state}`), 10); }
	});

	assert.deepEqual(await controller.run('status'), { ok: true, configured: false, connecting: false });
	assert.match((await controller.run('connect', { scopes: ['gmail'] })).error, /Upload your Google client file/);
	const done = await controller.run('connect', { scopes: ['gmail'] });

	assert.deepEqual(done, { ok: true, account: { email: 'a@x.com', scopes: ['gmail'] } });
	const exchange = calls.find((c) => c.url.endsWith('/exchange'));

	assert.equal(exchange.token, 'tok');
	assert.deepEqual(Object.keys(exchange.body).sort(), ['code', 'redirect_uri', 'verifier']);
	assert.ok(calls.every((c) => c.token === 'tok'));
	assert.equal((await controller.run('bogus')).ok, false);
});

test('the controller sends all five read-only scopes to the consent page when all are ticked', async () => {
	let scope = '';
	const fetchImpl = async (url) => {
		if (String(url).endsWith('/api/google/client')) return Response.json({ configured: true, projectId: 'p', clientIdTail: 'x', clientId: CLIENT });
		if (String(url).endsWith('/api/google/exchange')) return Response.json({ account: { email: 'a@x.com', scopes: [] } });

		return Response.json({ error: 'no' }, { status: 404 });
	};
	const controller = createGoogleController({
		storeUrl: 'http://store.test', token: () => 'tok', fetchImpl,
		openUrl: async (url) => { const q = Object.fromEntries(new URL(url).searchParams); scope = q.scope; setTimeout(() => void fetch(`${q.redirect_uri}?code=c1&state=${q.state}`), 10); }
	});

	assert.equal((await controller.run('connect', { scopes: ['gmail', 'calendar', 'drive', 'contacts', 'tasks'] })).ok, true);
	assert.deepEqual(scope.split(' '), ['openid', 'email', ...['gmail', 'calendar', 'drive', 'contacts', 'tasks'].map((n) => `https://www.googleapis.com/auth/${n}.readonly`)]);
	assert.ok(!scope.includes('auth/drive ') && !scope.endsWith('auth/drive') && !/\.send|\.modify|\.file/.test(scope)); // nothing that writes
});

const CONNECTORS = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../store/tests/vectors/connectors-describe.json'), 'utf8'));

test('fingerprintOf: accounts are sorted and lowercased, an empty list changes nothing', () => {
	const base = { name: 'n', prompt: 'p', schedule: 'every 1h', access: [{ connector: 'web' }, { connector: 'sandbox' }] };
	const withAccounts = (accounts) => ({ ...base, access: [...base.access, { connector: 'google', accounts }] });

	assert.equal(fingerprintOf(withAccounts([]), CONNECTORS), fingerprintOf(base, CONNECTORS));
	assert.equal(fingerprintOf(withAccounts(['B@y.com', 'a@x.com']), CONNECTORS), fingerprintOf(withAccounts(['a@x.com', 'b@y.com']), CONNECTORS));
	assert.notEqual(fingerprintOf(withAccounts(['a@x.com']), CONNECTORS), fingerprintOf(base, CONNECTORS));
});

test('the approval dialog says which accounts a job can read, and nothing for a job with none', async () => {
	const job = { id: 'j-00000001', name: 'Mail', prompt: 'p', schedule: 'every 1h', report: 'always', access: [{ connector: 'google', accounts: ['a@x.com', 'b@y.com'] }] };
	const electron = { safeStorage: { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() }, Notification: class {}, dialog: {}, app: {} };
	const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'margin-gtest-'));
	const posted = [];
	const fetchImpl = async (url, init) => {
		if (String(url).endsWith('/api/schedule/approver')) return Response.json({ public: null });
		if (String(url).endsWith('/api/connectors')) return Response.json({ connectors: CONNECTORS });
		if (String(url).endsWith('/api/schedule')) return Response.json({ jobs: [job] });
		posted.push(JSON.parse(init.body));

		return Response.json({ job });
	};
	const controller = createScheduleController({ keyDir: dir, storeUrl: 'http://store.test', parent: () => null, electron, fetchImpl });
	let shown;

	controller.setConfirm(async (options) => { shown = options; return true; });
	try {
		const result = await controller.approve(job.id);

		assert.equal(result.ok, true);
		assert.ok(shown.detail.startsWith('It may use:\n  - Google (read-only): a@x.com, b@y.com'));
		assert.equal(posted[0].fingerprint, fingerprintOf(job, CONNECTORS)); // signed over what was shown, the accounts included
		job.access = [{ connector: 'web' }];
		await controller.approve(job.id);
		assert.ok(!shown.detail.includes('Google'));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('a downloaded client file or token is ignored by git', () => {
	for (const where of ['../../.gitignore', '../.gitignore']) {
		const text = fs.readFileSync(path.resolve(__dirname, where), 'utf8');

		for (const pattern of ['client_secret*.json', '*.apps.googleusercontent.com.json', 'server.env']) assert.ok(text.split('\n').includes(pattern), `${where} lacks ${pattern}`);
	}
	assert.ok(crypto);
});

test('cancel closes the loopback, rejects the waiting connect and frees connecting; pending shows the address only while waiting', async () => {
	const fetchImpl = async (url) => Response.json(String(url).endsWith('/api/google/client') ? { configured: true, projectId: 'p', clientIdTail: 'x', clientId: CLIENT } : {});
	const opened = [];
	const controller = createGoogleController({ storeUrl: 'http://store.test', token: () => 't', fetchImpl, openUrl: async (url) => void opened.push(url) });

	assert.deepEqual(await controller.run('pending'), { ok: true, url: null });
	const waiting = controller.run('connect', { scopes: ['gmail'] });

	for (let i = 0; i < 50 && !opened.length; i++) await new Promise((r) => setTimeout(r, 20));
	const { url } = await controller.run('pending');

	assert.equal(url, opened[0]);
	assert.match(url, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
	assert.equal((await controller.run('status')).connecting, true);
	assert.match((await controller.run('connect', { scopes: ['gmail'] })).error, /already open/);
	const redirect = new URL(url).searchParams.get('redirect_uri');

	assert.deepEqual(await controller.run('cancel'), { ok: true });
	assert.deepEqual(await waiting, { ok: false, error: 'Sign-in cancelled.' });
	assert.deepEqual(await controller.run('pending'), { ok: true, url: null });
	assert.equal((await controller.run('status')).connecting, false);
	await assert.rejects(fetch(redirect), /fetch failed/); // the loopback is closed
	assert.deepEqual(await controller.run('cancel'), { ok: true }); // nothing waiting: harmless
});

test('open opens only the pending address', async () => {
	const fetchImpl = async (url) => Response.json(String(url).endsWith('/api/google/client') ? { configured: true, projectId: 'p', clientIdTail: 'x', clientId: CLIENT } : {});
	const opened = [];
	const controller = createGoogleController({ storeUrl: 'http://store.test', token: () => 't', fetchImpl, openUrl: async (url) => void opened.push(url) });

	assert.equal((await controller.run('open', { url: 'https://accounts.google.com/x' })).ok, false); // nothing pending
	const waiting = controller.run('connect', { scopes: ['gmail'] });

	for (let i = 0; i < 50 && !opened.length; i++) await new Promise((r) => setTimeout(r, 20));
	const { url } = await controller.run('pending');

	assert.equal((await controller.run('open', { url: 'https://evil.example/' })).ok, false);
	assert.equal((await controller.run('open', {})).ok, false);
	assert.equal(opened.length, 1);
	assert.deepEqual(await controller.run('open', { url }), { ok: true });
	assert.deepEqual(opened, [url, url]);
	await controller.run('cancel');
	await waiting;
	assert.equal((await controller.run('open', { url })).ok, false); // after the sign-in ended
});

test('the Google controller opens the sign-in only through openUrl (the default browser) and never touches a browser, window or view of the app', () => {
	for (const file of ['../google/controller.js', '../google/oauth.js']) {
		const code = fs.readFileSync(path.resolve(__dirname, file), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

		assert.ok(!/require\(['"](electron|\.\.\/browser|\.\/browser)/.test(code), `${file} must not load electron or the in-app browser`);
		assert.ok(!/BrowserWindow|WebContentsView|BrowserView|webContents|<iframe|agentBrowser/.test(code), `${file} must not create a window, view or frame`);
	}
	const main = fs.readFileSync(path.resolve(__dirname, '../main.js'), 'utf8');

	assert.match(main, /createGoogleController\(\{[^}]*openUrl: \(url\) => shell\.openExternal\(url\)/); // the one sink is the system browser
});

test('connecting twice with different Google accounts gives two accounts (the second does not replace the first)', async () => {
	const emails = ['ann@x.com', 'bob@y.com'];
	const store = [];
	const fetchImpl = async (url, init) => {
		if (String(url).endsWith('/api/google/client')) return Response.json({ configured: true, projectId: 'p', clientIdTail: 'x', clientId: CLIENT });
		if (String(url).endsWith('/api/google/exchange')) {
			const account = { email: emails[store.length], scopes: ['gmail'] };

			store.push(account);

			return Response.json({ account });
		}

		return Response.json({ error: 'no' }, { status: 404 });
	};
	const controller = createGoogleController({
		storeUrl: 'http://store.test', token: () => 'tok', fetchImpl,
		openUrl: async (url) => { const q = Object.fromEntries(new URL(url).searchParams); setTimeout(() => void fetch(`${q.redirect_uri}?code=c&state=${q.state}`), 10); }
	});
	const first = await controller.run('connect', { scopes: ['gmail'] });
	const second = await controller.run('connect', { scopes: ['gmail'] });

	assert.equal(first.account.email, 'ann@x.com');
	assert.equal(second.account.email, 'bob@y.com');
	assert.deepEqual(store.map((a) => a.email), ['ann@x.com', 'bob@y.com']);
});

test('a bare request to the loopback port (no state, code or error) is ignored and does not spend the one chance', async () => {
	const server = await startLoopback({ state: 'good-state' });

	assert.equal((await fetch(server.redirectUri)).status, 404); // another program poking the port
	const pending = fetch(`${server.redirectUri}?code=real&state=good-state`);

	assert.equal(await server.done, 'real'); // the real redirect still works afterwards
	server.answer({ ok: true });
	assert.equal((await pending).status, 200);
});
