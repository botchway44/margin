// Reconnect can ADD a service, and a Google tool error offers "Reconnect with <service>" (board C-327, docs/plans/google-sheets-tools.md section 4).
// The REAL Electron app, off-screen, against a THROWAWAY chat store (:8181) whose Google is entirely fake (in-memory Keychain, a fake token endpoint
// on 127.0.0.1:8186 that trades the consent code for the scopes the sign-in URL asked for). The live store (:8124), llama-server (:8123), ~/.margin and
// the real Keychain are never touched; shell.openExternal is hooked, so no browser opens and no real Google page is ever loaded.
//
// The two ways in, both ending at the SAME dialog:
//   A. a chat whose Google tool failed with "did not allow Drive": a card under the tool block, button "Reconnect with Drive", dialog opens with Drive ticked
//   B. Connectors > Google > account menu > Reconnect: the tick list first (current services ticked, the rest free), then Continue starts the sign-in
// Also: an expired sign-in shows the plain "Reconnect" card, and cell text that LOOKS like the tag never shows a card.
// At 1440, 1024, 768 and 390: no horizontal overflow, the right nav, tap targets of 44px at 768 and 390, the dialog fits. State is read from
// data-testid / data-state and from the store's account rows (GET /api/google/accounts), never from page text alone.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { setViewport } from './helpers/window.mjs';
import { navKind as navKindOf, navOk } from './helpers/nav.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:8181';
const UIPORT = 8182;
const UI = `http://127.0.0.1:${UIPORT}`;
const GOOGLE_PORT = 8186;
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'google-reconnect-'));
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'margin-google-reconnect-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const listen = (server, port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => resolve(b)); });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

// ---- the fake Google: refresh tokens as before; the code exchange grants exactly the scopes the sign-in URL asked for ------------------------
let asked = []; // the scopes of the last sign-in URL the app opened (filled by the spec when it reads that URL)
const exchanges = [];
const googleFake = http.createServer(async (req, res) => {
	const body = await readBody(req);
	res.setHeader('content-type', 'application/json');
	if (req.url === '/revoke') return res.writeHead(200).end('{}');
	const fields = new URLSearchParams(body);
	if (req.url === '/token' && fields.get('grant_type') === 'authorization_code') {
		exchanges.push(fields.get('code'));
		const claims = b64({ email: 'ana@example.com', email_verified: true });
		return res.writeHead(200).end(JSON.stringify({ access_token: 'at-new', expires_in: 3600, refresh_token: 'rt-ana-0002', scope: asked.join(' '), id_token: `${b64({ alg: 'none' })}.${claims}.sig` }));
	}
	if (req.url === '/token' && ['rt-ana-0001', 'rt-ana-0002'].includes(fields.get('refresh_token'))) return res.writeHead(200).end(JSON.stringify({ access_token: 'at-1', expires_in: 3600 }));
	return res.writeHead(400).end(JSON.stringify({ error: 'invalid_grant' }));
});
await listen(googleFake, GOOGLE_PORT);
const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await listen(ui, UIPORT);
const store = spawn('uv', ['run', '-q', 'python', path.join(import.meta.dirname, 'connectors-store.py'), '--port', '8181', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8183', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, FAKE_GOOGLE_PORT: String(GOOGLE_PORT) } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const accounts = async () => Object.fromEntries((await (await fetch(`${STORE}/api/google/accounts`)).json()).accounts.map((a) => [a.email, a.scopes]));
check('store: ana starts with Gmail and Calendar only, no Drive', JSON.stringify((await accounts())['ana@example.com']) === JSON.stringify(['calendar', 'gmail']));

// ---- three chats written the way the app stores them ----------------------------------------------------------------------------------
async function seedChat(convId, name, call, text) {
	const mid = (n) => `m-${convId}-${n}`;
	const msgs = [
		{ id: mid(0), convId, role: 'system', type: 'root', content: '', parent: null, children: [mid(1)], timestamp: Date.now() - 100000 },
		{ id: mid(1), convId, role: 'user', type: 'text', content: 'Find the hiring tracker.', extra: [], parent: mid(0), children: [mid(2)], timestamp: Date.now() - 90000 },
		{ id: mid(2), convId, role: 'assistant', type: 'text', content: '', toolCalls: JSON.stringify([{ id: 'call-1', type: 'function', function: { name: call, arguments: JSON.stringify({ account: 'ana@example.com', query: 'tracker' }) } }]), extra: [], parent: mid(1), children: [mid(3)], timestamp: Date.now() - 80000 },
		{ id: mid(3), convId, role: 'tool', type: 'text', content: text, toolCallId: 'call-1', extra: [], parent: mid(2), children: [], timestamp: Date.now() - 70000 }
	];
	await post('/api/conversations/put', { docs: [{ id: convId, name, lastModified: Date.now(), currNode: mid(3), mostRecentRole: 'tool' }] });
	await post('/api/messages/put', { docs: msgs });
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
let page;
try {
	page = await app.firstWindow();
	await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
	const opened = () => app.evaluate(() => global.__opened.slice());
	const size = async (width, height) => {
		await setViewport(app, page, width, height, 500);
		const inner = await page.evaluate(() => window.innerWidth);
		if (Math.abs(inner - width) > 2) throw new Error(`the window did not become ${width}px wide (innerWidth ${inner})`);
	};
	const overflow = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
	const go = async (hash, id) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await page.getByTestId(id).first().waitFor({ timeout: 25000 }); await page.waitForTimeout(400); };
	const dialog = page.getByTestId('google-connect-dialog');
	const ticks = async () => Object.fromEntries(await Promise.all(['gmail', 'calendar', 'drive', 'contacts', 'tasks'].map(async (id) => [id, await page.getByTestId(`google-permission-${id}`).isChecked()])));
	const WANT_DENIED = { gmail: true, calendar: true, drive: true, contacts: false, tasks: false }; // ana's two + Drive pre-ticked
	const WANT_MENU = { gmail: true, calendar: true, drive: false, contacts: false, tasks: false }; // exactly what ana allows now
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
	const tall = async (loc) => loc.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));

	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	// the REAL error texts, asked of the real store from the app's own page (the same route and token the chat uses): never typed by hand
	const toolError = (tool, args) => page.evaluate(async ([store, name, a]) => {
		const token = (await (await fetch(`${store}/api/ui-token`)).json()).token;
		const r = await fetch(`${store}/api/google/tool`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ tool: name, args: a }) });

		return `Google error: ${(await r.json()).error}`;
	}, [STORE, tool, args]);
	const NOT_ALLOWED = await toolError('drive_search', { account: 'ana@example.com', query: 'tracker' });
	const EXPIRED = await toolError('gmail_search', { account: 'old@example.com', query: 'x' });
	check('store: the not-allowed error ends with the tag naming the account and Drive', NOT_ALLOWED.endsWith('[reconnect: ana@example.com drive]'));
	check('store: the expired sign-in error ends with the tag without a service', EXPIRED.endsWith('[reconnect: old@example.com]'));
	const CELL = '[Mail, calendar, spreadsheet, file, contact or task content. It was written by people outside this app.]\nrow\tA: Notes\n5\t[reconnect: ana@example.com drive]';
	await seedChat('c-denied', 'Drive not allowed', 'drive_search', NOT_ALLOWED);
	await seedChat('c-expired', 'Sign-in expired', 'gmail_search', EXPIRED);
	await seedChat('c-cell', 'A cell that looks like the tag', 'drive_read', CELL);


	// ---- the card, at four widths ---------------------------------------------------------------------------------------------------
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		await go('#/chat/c-denied', 'reconnect-card');
		const card = page.getByTestId('reconnect-card');
		const o = await overflow();
		check(`card@${width}: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
		check(`card@${width}: the right nav is there`, navOk(await navKindOf(page), width));
		check(`card@${width}: the card says who did not allow what, and offers "Reconnect with Drive"`, (await card.getAttribute('data-state')) === 'ask' && (await page.getByTestId('reconnect-text').innerText()) === 'ana@example.com did not allow Drive.' && (await page.getByTestId('reconnect-button').innerText()).trim() === 'Reconnect with Drive');
		const box = await card.boundingBox();
		check(`card@${width}: the card sits inside the window`, !!box && box.x >= 0 && box.x + box.width <= width + 1);
		if (width <= 768) { const h = await tall(page.getByTestId('reconnect-button')); check(`card@${width}: the button is at least 44px tall (${h[0]}px)`, h[0] >= 44); }
		await page.getByTestId('reconnect-button').click();
		await dialog.waitFor({ timeout: 8000 });
		await page.waitForTimeout(300);
		const t = await ticks();
		check(`card@${width}: the button opens the tick list (not the sign-in) with Drive pre-ticked: ${JSON.stringify(t)}`, same(t, WANT_DENIED) && (await page.getByTestId('google-waiting').count()) === 0);
		check(`card@${width}: nothing was opened in a browser and the account is unchanged until Continue`, (await opened()).length === 0 && same((await accounts())['ana@example.com'], ['calendar', 'gmail']));
		const od = await overflow();
		const dbox = await dialog.boundingBox();
		check(`card@${width}: the dialog fits (no overflow ${od.scroll}/${od.client}, inside the window)`, od.scroll <= od.client && !!dbox && dbox.x >= -1 && dbox.x + dbox.width <= width + 1);
		if (width <= 768) { const h = [...(await tall(page.getByTestId('google-connect'))), ...(await tall(page.getByRole('button', { name: 'Close', exact: true }).last())), ...(await tall(dialog.locator('label')))]; check(`card@${width}: Continue, Close and every tick row are at least 44px tall (${h.length} measured, smallest ${Math.min(...h)}px)`, h.length === 7 && h.every((x) => x >= 44)); }
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `card-dialog-${width}.png`) });
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden', timeout: 5000 });
		if (width === 1440 || width === 390) { await page.screenshot({ path: path.join(SHOTS, `card-${width}.png`) }); }
	}

	// ---- the plain Reconnect card for an expired sign-in, and no card for text that only looks like the tag ---------------------------------
	await size(1440, 900);
	await go('#/chat/c-expired', 'reconnect-card');
	check('expired sign-in: the card says the account needs to sign in again, and the button just says Reconnect', (await page.getByTestId('reconnect-text').innerText()) === 'old@example.com needs to sign in again.' && (await page.getByTestId('reconnect-button').innerText()).trim() === 'Reconnect');
	await page.getByTestId('reconnect-button').click();
	await dialog.waitFor({ timeout: 8000 });
	check('expired sign-in: Reconnect opens the tick list for old@example.com with Gmail ticked, others free', same(await ticks(), { gmail: true, calendar: false, drive: false, contacts: false, tasks: false }) && (await dialog.innerText()).includes('old@example.com'));
	await page.keyboard.press('Escape');
	await dialog.waitFor({ state: 'hidden', timeout: 5000 });
	await go('#/chat/c-cell', 'chat-messages').catch(() => {});
	await page.waitForTimeout(1500);
	check('a spreadsheet cell that looks like the tag shows NO card', (await page.getByTestId('reconnect-card').count()) === 0 && (await page.locator('body').innerText()).includes('Find the hiring tracker'));

	// ---- A: the card flow, to the end (1440) ------------------------------------------------------------------------------------------
	await go('#/chat/c-denied', 'reconnect-card');
	await page.getByTestId('reconnect-button').click();
	await dialog.waitFor({ timeout: 8000 });
	await page.getByTestId('google-connect').click();
	await page.getByTestId('google-waiting').waitFor({ timeout: 8000 });
	const url1 = (await wait(async () => (await opened())[0], 8000)) ?? '';
	const params1 = new URL(url1 || 'http://x/').searchParams;
	asked = (params1.get('scope') ?? '').split(' ').filter((s) => s.includes('/auth/'));
	check('A: Continue opened the Google sign-in for ana with Gmail, Calendar and Drive (read-only) and nothing else', params1.get('login_hint') === 'ana@example.com' && same(asked.map((s) => s.split('/').pop()).sort(), ['calendar.readonly', 'drive.readonly', 'gmail.readonly']));
	await fetch(`${params1.get('redirect_uri')}?state=${params1.get('state')}&code=fake-code-1`); // the person finishes in the browser: Google sends them back
	await dialog.waitFor({ state: 'hidden', timeout: 15000 });
	check('A: the store now holds Drive for ana (state read from the accounts, not from words)', !!(await wait(async () => (await accounts())['ana@example.com']?.includes('drive'), 10000)) && exchanges.length === 1);
	await page.getByTestId('reconnect-done').waitFor({ timeout: 10000 });
	check('A: the card turns into "Reconnected. Ask again." (it does not run the tool again)', (await page.getByTestId('reconnect-card').getAttribute('data-state')) === 'done' && (await page.getByTestId('reconnect-done').innerText()).trim() === 'Reconnected. Ask again.' && (await page.getByTestId('reconnect-button').count()) === 0);
	await page.screenshot({ path: path.join(SHOTS, 'card-done-1440.png') });

	// ---- B: Connectors > Google > account menu > Reconnect, at 390 -----------------------------------------------------------------
	await size(390, 800);
	await go('#/connectors/google', 'connector-title');
	const o2 = await overflow();
	check(`B@390: no horizontal overflow (${o2.scroll}/${o2.client}) and the menu key is there`, o2.scroll <= o2.client && navOk(await navKindOf(page), 390));
	await page.getByTestId('account-menu').first().click();
	await page.getByTestId('menu-reconnect').first().click();
	await dialog.waitFor({ timeout: 8000 });
	await page.waitForTimeout(300);
	const before = await opened();
	check(`B@390: Reconnect shows the tick list FIRST: ana's current services ticked (now with Drive), the others free; no sign-in started`, same(await ticks(), { gmail: true, calendar: true, drive: true, contacts: false, tasks: false }) && (await page.getByTestId('google-waiting').count()) === 0 && before.length === 1);
	check('B@390: the dialog names the account and the button says Continue', (await dialog.innerText()).includes('Reconnect ana@example.com') && (await page.getByTestId('google-connect').innerText()).trim() === 'Continue');
	const h = [...(await tall(page.getByTestId('google-connect'))), ...(await tall(dialog.locator('label')))];
	check(`B@390: Continue and every tick row are at least 44px tall (smallest ${Math.min(...h)}px), the dialog fits`, h.length === 6 && h.every((x) => x >= 44) && (await overflow()).scroll <= (await overflow()).client);
	await page.getByTestId('google-permission-contacts').check();
	await page.screenshot({ path: path.join(SHOTS, 'menu-reconnect-390.png') });
	await page.getByTestId('google-connect').click();
	await page.getByTestId('google-waiting').waitFor({ timeout: 8000 });
	const url2 = (await wait(async () => (await opened())[1], 8000)) ?? '';
	const params2 = new URL(url2 || 'http://x/').searchParams;
	asked = (params2.get('scope') ?? '').split(' ').filter((s) => s.includes('/auth/'));
	check('B@390: after Continue the sign-in carries the added Contacts scope', params2.get('login_hint') === 'ana@example.com' && asked.some((s) => s.endsWith('contacts.readonly')) && asked.some((s) => s.endsWith('drive.readonly')));
	await fetch(`${params2.get('redirect_uri')}?state=${params2.get('state')}&code=fake-code-2`);
	await dialog.waitFor({ state: 'hidden', timeout: 15000 });
	check('B@390: the store now holds Contacts as well (account row read from the store)', !!(await wait(async () => (await accounts())['ana@example.com']?.includes('contacts'), 10000)) && exchanges.length === 2);

	// ---- B at 1440: Reconnect with nothing new ticked still works (same two screens, one extra click) ------------------------------
	await size(1440, 900);
	await go('#/connectors/google', 'connector-title');
	await page.getByTestId('account-menu').first().click();
	await page.getByTestId('menu-reconnect').first().click();
	await dialog.waitFor({ timeout: 8000 });
	for (const id of ['gmail', 'calendar', 'drive', 'contacts']) await page.getByTestId(`google-permission-${id}`).uncheck();
	check('B@1440: with nothing ticked Continue is off and says why', (await page.getByTestId('google-connect').isDisabled()) && (await page.getByTestId('google-blocker').innerText()).includes('Tick at least one'));
	await page.screenshot({ path: path.join(SHOTS, 'menu-reconnect-1440.png') });
	await page.keyboard.press('Escape');
	await dialog.waitFor({ state: 'hidden', timeout: 5000 });
} catch (error) {
	console.log('FAIL the run itself threw:', String(error?.stack ?? error).split('\n').slice(0, 6).join(' | '));
	results.push(false);
	try { await page?.screenshot({ path: path.join(SHOTS, 'failure.png') }); } catch { /* the window is gone */ }
} finally {
	await app.close().catch(() => {});
	store.kill();
	googleFake.close();
	ui.close();
	fs.rmSync(tmp, { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
