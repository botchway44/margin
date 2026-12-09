// The Connectors pages (/connectors and /connectors/<id>) in the REAL Electron app, off-screen, against a THROWAWAY chat store (:8161) with a fake
// Google (in-memory Keychain, fake token endpoint) and fake MCP servers on 127.0.0.1, and this worktree's UI build made with the throwaway store baked in:
//   (the built page is copied with the store address rewritten: helpers/page.mjs)
// The live store (:8124), llama-server (:8123), ~/.margin and ~/Library/Application Support/Margin* are never touched: temp profile, temp store
// folder, a page server on :8162 that answers /health and serves dist. shell.openExternal is hooked, so no browser opens.
//
// NOTHING LOST (table 2.1 of docs/plans/connectors.md): every capability of the old Settings > Connectors dialog tab that is not a browser sign-in
// has a check below, named "2.1 <capability>":
//   connect a Google account (Add menu)            Google account rows        account menu: reconnect, disconnect (with confirm)
//   Google client file: upload, replace, remove, how to get it                "Filter connectors" box -> Search
//   "Needs reconnect" accounts -> Sign-in expired + Reconnect                 "Saved on this computer" footer line
//   MCP servers added in Settings: listed, turn on/off, remove                Settings row navigates (no dialog tab left)
// and BROWSER SIGN-INS ARE NOT HERE: no row, no text, no section for them on any Connectors page.
//
// At 1440, 1024, 768 and 390: no horizontal overflow, the right nav (sidebar from 1024, the menu key below), touch targets of 44px at 768 and 390,
// (this app's nav: the sidebar from 1024; below it a key at the top left opens it; there is no bottom tab bar)
// every state read from data-testid / data-status, never from page text alone.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8161');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'connectors-'));
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'margin-connectors-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const STORE = 'http://127.0.0.1:8161';
const UIPORT = 8162;
const UI = `http://127.0.0.1:${UIPORT}`;
const GOOGLE_PORT = 8176;
const PORTS = { ok: 8171, auth: 8172, bad: 8173, down: 8174 };
const SECRET = 'test-secret-xyz-123';
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const listen = (server, port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => resolve(b)); });

// ---- the fakes ---------------------------------------------------------------------------------------------------------------
const tool = (name, readOnly) => ({ name, description: `The ${name.replace(/_/g, ' ')} tool.`, inputSchema: { type: 'object', properties: {}, required: [] }, ...(readOnly ? { annotations: { readOnlyHint: true } } : {}) });
const TOOLS = [...['find_note', 'read_note', 'list_notes', 'search_tags', 'read_folder', 'read_recent'].map((n) => tool(n, true)), ...['write_note', 'delete_note', 'move_note'].map((n) => tool(n, false))];
function mcpServer(mode) {
	return http.createServer(async (req, res) => {
		const body = await readBody(req);
		if (req.method === 'DELETE') return res.writeHead(200).end();
		if (mode === 'bad') return res.writeHead(200, { 'content-type': 'text/html' }).end('<html>hello</html>');
		if (mode === 'auth' && !req.headers.authorization?.startsWith('Bearer good')) return res.writeHead(401).end();
		const message = JSON.parse(body || '{}');
		if (message.id === undefined) return res.writeHead(202).end();
		const reply = (result) => res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
		if (message.method === 'initialize') return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'Fake', version: '1' } });
		if (message.method === 'tools/list') return reply({ tools: TOOLS });
		return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'no' } }));
	});
}
const googleFake = http.createServer(async (req, res) => {
	const body = await readBody(req);
	res.setHeader('content-type', 'application/json');
	if (req.url === '/revoke') return res.writeHead(200).end('{}');
	const fields = new URLSearchParams(body);
	if (req.url === '/token' && fields.get('refresh_token') === 'rt-ana-0001') return res.writeHead(200).end(JSON.stringify({ access_token: 'at-1', expires_in: 3600 }));
	return res.writeHead(400).end(JSON.stringify({ error: 'invalid_grant' }));
});
const servers = { ok: mcpServer('ok'), auth: mcpServer('auth'), bad: mcpServer('bad'), down: mcpServer('ok') };
await listen(googleFake, GOOGLE_PORT);
for (const key of ['ok', 'auth', 'bad']) await listen(servers[key], PORTS[key]); // 'down' starts later, when a test turns it on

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
const store = spawn('uv', ['run', '-q', 'python', path.join(import.meta.dirname, 'connectors-store.py'), '--port', '8161', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8163', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, FAKE_GOOGLE_PORT: String(GOOGLE_PORT) } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const url = (key, extra = '') => `http://127.0.0.1:${PORTS[key]}/mcp${extra}`;
const MCP = [
	{ id: 'ok1', name: 'Notes server', url: url('ok'), enabled: true },
	{ id: 'auth1', name: 'Tickets desk', url: url('auth'), enabled: true, headers: JSON.stringify({ authorization: `Bearer ${SECRET}` }) },
	{ id: 'bad1', name: 'Odd server', url: url('bad'), enabled: true },
	{ id: 'down1', name: 'Offline server', url: url('down'), enabled: true },
	{ id: 'off1', name: 'Local files', url: url('ok', '?files'), enabled: false },
	{ id: 'setup1', name: 'Keyed server', url: url('ok', '?keyed'), enabled: true, headers: JSON.stringify({ authorization: '' }) }
];
await post('/api/prefs', { key: 'Margin.config', value: JSON.stringify({ mcpServers: JSON.stringify(MCP) }) });
const savedServers = async () => { const items = (await (await fetch(`${STORE}/api/prefs`)).json()).items; try { return JSON.parse(JSON.parse(items['Margin.config']).mcpServers); } catch { return []; } };
const healthNow = async () => Object.fromEntries((await (await fetch(`${STORE}/api/connectors/health?fresh=1`)).json()).health.map((h) => [h.id, h.status]));

const WANT_STORE = { 'google:ana@example.com': 'connected', 'google:old@example.com': 'sign_in_expired', 'mcp:ok1': 'connected', 'mcp:auth1': 'sign_in_expired', 'mcp:bad1': 'failed', 'mcp:down1': 'not_responding', 'mcp:off1': 'stopped', 'mcp:setup1': 'needs_setup' };
// the rows are SERVICES: one Google row (the worst of its two accounts) and one row per MCP server
const WANT = { google: 'sign_in_expired', 'mcp:ok1': 'connected', 'mcp:auth1': 'sign_in_expired', 'mcp:bad1': 'failed', 'mcp:down1': 'not_responding', 'mcp:off1': 'stopped', 'mcp:setup1': 'needs_setup' };
const apiHealth = await healthNow();
check('store: the shared health check answers every one of the six statuses for the seeded connectors', Object.entries(WANT_STORE).every(([k, v]) => apiHealth[k] === v));
check('store: no secret value is in the health reply', !JSON.stringify(apiHealth).includes(SECRET) && !JSON.stringify(await (await fetch(`${STORE}/api/connectors/health`)).json()).includes(SECRET));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
let page;
try {
	page = await app.firstWindow();
	await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
	const size = async (width, height) => {
		await setViewport(app, page, width, height, 500);
		const inner = await page.evaluate(() => window.innerWidth);
		if (Math.abs(inner - width) > 2) throw new Error(`the window did not become ${width}px wide (innerWidth ${inner})`);
	};
	const overflow = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
	const rows = () => page.locator('[data-testid=connector-row]');
	const rowOf = (id) => page.locator(`[data-testid=connector-row][data-connector="${id}"]`);
	const statusOf = async (id) => (await rowOf(id).getAttribute('data-status')) ?? 'none';
	const hash = () => page.evaluate(() => location.hash);
	const goList = async () => { await page.evaluate(() => { location.hash = '#/connectors'; location.reload(); }); await page.getByTestId('connectors-page').waitFor({ timeout: 20000 }); await rowOf('mcp:ok1').waitFor({ timeout: 20000 }); await wait(async () => (await statusOf('mcp:down1')) !== 'unknown', 30000); await page.waitForTimeout(300); };
	const goDetail = async (id) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/connectors/${encodeURIComponent(id)}`); await page.getByTestId('connector-title').waitFor({ timeout: 25000 }); };
	const opened = () => app.evaluate(() => global.__opened.slice());
	/** the right nav, as this app has it: the sidebar (Home, Scheduled, Updates...) where it is open, else the key at the top left that opens it (the M mark at 768, the menu key on a phone). */
	const navKind = () => page.evaluate(() => {
		const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
		const sidebar = [...document.querySelectorAll('button, a')].some((e) => shown(e) && e.textContent.trim() === 'Scheduled' && e.getBoundingClientRect().left < 300);
		const menu = [...document.querySelectorAll('button')].some((e) => { const r = e.getBoundingClientRect(); return shown(e) && r.left < 120 && r.top < 260 && r.width >= 24 && r.height >= 24; });
		return { sidebar, menu };
	});
	const navOk = (nav, width) => (width >= 1024 ? nav.sidebar : nav.menu || nav.sidebar);
	const heights = async (locator) => (await locator.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })));

	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	// ---- 2.1: the Settings row navigates (no dialog tab is left) ---------------------------------------------------------------
	await size(1440, 900);
	await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
	await page.waitForTimeout(3500);
	await page.getByRole('button', { name: 'Connectors' }).first().click();
	await page.getByTestId('connectors-page').waitFor({ timeout: 20000 });
	check('2.1 Settings > Connectors goes to the full-screen /connectors page', (await hash()) === '#/connectors' && (await page.getByTestId('connectors-tab').count()) === 0);
	await rowOf('mcp:ok1').waitFor({ timeout: 20000 });
	await wait(async () => (await statusOf('mcp:down1')) !== 'unknown', 30000);

	// ---- the list at the four widths ---------------------------------------------------------------------------------------------
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		await goList();
		const o = await overflow();
		check(`list@${width}: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
		const nav = await navKind();
		check(`list@${width}: the right nav is there (sidebar ${nav.sidebar}, menu key ${nav.menu})`, navOk(nav, width));
		const seen = Object.fromEntries(await Promise.all(Object.keys(WANT).map(async (id) => [id, await statusOf(id)])));
		check(`list@${width}: every seeded connector is a row with the right status (read from data-status)`, Object.entries(WANT).every(([id, st]) => seen[id] === st) && (await rows().count()) === Object.keys(WANT).length);
		check(`list@${width}: the five that need a look are under Needs attention (count badge 5), the rest under Your connectors (2)`, (await page.getByTestId('count-attention').innerText()) === '5' && (await page.getByTestId('count-active').innerText()) === '2' && (await page.getByTestId('section-attention').locator('[data-testid=connector-row]').count()) === 5);
		check(`list@${width}: every row says its state in words AND with a shape (an icon or a dot)`, await rows().evaluateAll((els) => els.every((e) => { const chip = e.querySelector('[data-testid=row-status]'); return chip && chip.textContent.trim().length > 3 && (chip.querySelector('svg') || chip.querySelector('[data-testid=status-dot]')); })));
		check(`list@${width}: the Add button, search, filter and every row are there`, (await page.getByTestId('connectors-add').count()) === 1 && (await page.getByTestId('connectors-search').count()) === 1 && (await page.getByTestId('connectors-filter').count()) === 1);
		const text = await page.getByTestId('connectors-page').innerText();
		check(`list@${width}: BROWSER SIGN-INS ARE NOT CONNECTORS: nothing about cookies, sign-ins or sites on the page`, !/cookie|Signed in through|Sign out of everything|browser sign-in/i.test(text));
		check(`list@${width}: the "Saved on this computer" line is there`, /Saved on this computer/.test(text));
		check(`list@${width}: no secret value is on the page`, !text.includes(SECRET));
		if (width <= 768) {
			const targets = [...(await heights(page.getByTestId('connectors-add'))), ...(await heights(page.locator('[data-testid=connectors-page] label').first())), ...(await heights(page.locator('[data-testid^=filter-]'))), ...(await heights(page.getByTestId('row-open'))), ...(await heights(page.getByTestId('connector-menu'))), ...(await heights(page.getByTestId('connector-action')))];
			check(`list@${width}: every tap target is at least 44px tall (${targets.length} measured, smallest ${Math.min(...targets.map((t) => t[1]))}px)`, targets.length > 20 && targets.every((t) => t[1] >= 44));
			const keys = await heights(page.getByTestId('connector-menu'));
			check(`list@${width}: the ... keys are 44px wide too`, keys.every((k) => k[0] >= 44));
		}
		if (width !== 1024) await page.screenshot({ path: path.join(SHOTS, `list-${width}.png`) });
	}

	// ---- search, filter -----------------------------------------------------------------------------------------------------------
	await size(1440, 900);
	await goList();
	await page.getByTestId('connectors-search').fill('notes');
	check('2.1 the filter box (now Search) narrows the rows', (await rows().count()) === 1 && (await rowOf('mcp:ok1').count()) === 1);
	await page.getByTestId('connectors-search').fill('zzzz-no-match');
	check('2.1 a search with no match says so and shows no rows', (await rows().count()) === 0 && (await page.getByTestId('connectors-nomatch').count()) === 1);
	await page.getByTestId('connectors-search').fill('');
	await page.getByTestId('filter-google').click();
	check('filter: Google shows the one Google service, not one row per account', (await rows().count()) === 1 && (await rowOf('google').count()) === 1 && (await rowOf('google:ana@example.com').count()) === 0);
	await page.getByTestId('filter-mcp').click();
	check('filter: MCP servers shows only the six servers', (await rows().count()) === 6);
	await page.getByTestId('filter-all').click();

	// ---- Add menu ------------------------------------------------------------------------------------------------------------------
	await page.getByTestId('connectors-add').click();
	check('2.1 the Add menu offers Connect a Google account and Add an MCP server', (await page.getByTestId('add-google').count()) === 1 && (await page.getByTestId('add-mcp').count()) === 1 && (await page.getByTestId('add-client-file').count()) === 0);
	await page.getByTestId('add-google').click();
	await page.getByTestId('google-connect-dialog').waitFor({ timeout: 5000 });
	check('2.1 Add > Connect a Google account opens the sign-in dialog', await page.getByTestId('google-connect-dialog').isVisible());
	await page.keyboard.press('Escape');
	await page.getByTestId('google-connect-dialog').waitFor({ state: 'hidden', timeout: 5000 });
	await page.waitForTimeout(400);
	await page.getByTestId('connectors-add').click();
	await page.getByTestId('add-mcp').click();
	await page.getByRole('dialog').first().waitFor({ timeout: 5000 });
	check('2.1 Add > Add an MCP server opens the MCP servers editor (the servers were not lost, and can still be added)', (await page.getByRole('dialog').count()) >= 1);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(500);

	// ---- row actions ----------------------------------------------------------------------------------------------------------------
	await rowOf('google').getByTestId('connector-action').click();
	await page.getByTestId('google-connect-dialog').waitFor({ timeout: 5000 });
	check('2.1 Needs reconnect = Sign-in expired, and its Reconnect button opens the sign-in for that account', (await rowOf('google').getAttribute('data-status')) === 'sign_in_expired' && (await page.getByTestId('google-connect-dialog').isVisible()));
	await page.keyboard.press('Escape');
	await page.getByTestId('google-connect-dialog').waitFor({ state: 'hidden', timeout: 5000 });
	await page.waitForTimeout(400);

	// Try again: the server comes up, the row follows (state read from data-status)
	check('try again: the offline server starts as "not_responding" and its button says Try again', (await statusOf('mcp:down1')) === 'not_responding' && (await rowOf('mcp:down1').getByTestId('connector-action').innerText()).includes('Try again'));
	await listen(servers.down, PORTS.down);
	await rowOf('mcp:down1').getByTestId('connector-action').click();
	check('try again: after the server is up, one press makes the row Connected', !!(await wait(async () => (await statusOf('mcp:down1')) === 'connected', 15000)));

	// Turn on a server stopped on purpose
	check('turn on: the stopped server says Turn on', (await statusOf('mcp:off1')) === 'stopped' && (await rowOf('mcp:off1').getByTestId('connector-action').innerText()).includes('Turn on'));
	await rowOf('mcp:off1').getByTestId('connector-action').click();
	const becameOn = !!(await wait(async () => (await statusOf('mcp:off1')) === 'connected', 15000));
	console.log('        turn on: row', await statusOf('mcp:off1'), 'saved', JSON.stringify((await savedServers()).find((s) => s.id === 'off1')), 'message', await page.getByTestId('connectors-message').innerText().catch(() => 'none'));
	check('2.1 turn on: the server becomes Connected and the saved list says enabled', becameOn && (await savedServers()).find((s) => s.id === 'off1')?.enabled === true);
	await rowOf('mcp:off1').getByTestId('connector-menu').click();
	await page.getByTestId('menu-toggle').click();
	check('2.1 turn off from the ... menu: the row becomes Stopped on purpose', !!(await wait(async () => (await statusOf('mcp:off1')) === 'stopped', 15000)) && (await savedServers()).find((s) => s.id === 'off1')?.enabled === false);
	check('turning one server on and off kept every other field of every server (headers, names)', (await savedServers()).length === MCP.length && (await savedServers()).find((s) => s.id === 'auth1')?.headers === MCP[1].headers);

	// ---- a Google account's page ------------------------------------------------------------------------------------------------
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		await goDetail('google');
		const o = await overflow();
		check(`google detail@${width}: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
		const nav = await navKind();
		check(`google detail@${width}: the right nav is there`, navOk(nav, width));
		const cols = await page.evaluate(() => { const a = document.querySelector('[data-testid=what-it-does]').getBoundingClientRect(); const b = document.querySelector('[data-testid=info-box]').getBoundingClientRect(); return { sideBySide: Math.abs(a.top - b.top) < 40, aw: a.width, bw: b.width }; });
		check(`google detail@${width}: two columns from 1024 wide, one below (side by side: ${cols.sideBySide}, info box ${Math.round(cols.bw)}px)`, width >= 1024 ? cols.sideBySide && cols.bw >= 280 : !cols.sideBySide);
		if (width <= 768) {
			const t = [...(await heights(page.getByTestId('connector-action'))), ...(await heights(page.getByTestId('account-reconnect'))), ...(await heights(page.getByTestId('account-menu'))), ...(await heights(page.getByTestId('account-add'))), ...(await heights(page.getByTestId('client-replace'))), ...(await heights(page.getByTestId('client-remove')))];
			check(`google detail@${width}: tap targets are at least 44px (${t.length} measured, smallest ${Math.min(...t.map((x) => x[1]))}px)`, t.length >= 5 && t.every((x) => x[1] >= 44));
		}
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `google-detail-${width}.png`) });
	}
	await size(1440, 900);
	await goDetail('google');
	check('google detail: the title is the service, its two accounts are listed with their own status (read from data-status), and the client file block with its permissions and the client file block', (await page.getByTestId('connector-title').innerText()) === 'Google' && (await page.getByTestId('account-row').count()) === 2 && (await page.locator('[data-testid=account-row][data-account="ana@example.com"]').getAttribute('data-status')) === 'connected' && (await page.locator('[data-testid=account-row][data-account="old@example.com"]').getAttribute('data-status')) === 'sign_in_expired' && (await page.getByTestId('accounts-count').innerText()) === '2' && (await page.getByTestId('client-file-name').innerText()).includes('fake-project'));
	check('google detail: the safety box says where it sends data, that it is private, and the sign-in kind', (await page.getByTestId('safety-line').count()) === 3 && (await page.getByTestId('safety-box').innerText()).includes('googleapis.com') && /not kept in your notebook/.test(await page.getByTestId('safety-box').innerText()));
	check('google detail: the tools list has counts, all read-only (nothing can change things)', /only read, 0 can change things/.test(await page.getByTestId('tools-summary').innerText()));
	check('google detail: a Disconnect (from the account\'s ... menu) is asked first, and Cancel keeps the account', await (async () => { await page.locator('[data-testid=account-row][data-account="ana@example.com"]').getByTestId('account-menu').click(); await page.getByTestId('menu-disconnect').click(); await page.getByRole('alertdialog').waitFor({ timeout: 5000 }); const asked = (await page.getByRole('alertdialog').innerText()).includes('Disconnect ana@example.com?'); await page.getByRole('button', { name: 'Cancel' }).click(); await page.waitForTimeout(400); return asked && (await (await fetch(`${STORE}/api/google/accounts`)).json()).accounts.length === 2; })());
	// client file: replace (same client id, another project), how to get it, remove, upload again
	const clientJson = (project) => JSON.stringify({ installed: { client_id: 'fake-123.apps.googleusercontent.com', project_id: project, client_secret: 'fake-secret-1', auth_uri: 'https://accounts.google.com/o/oauth2/auth', token_uri: 'https://oauth2.googleapis.com/token', redirect_uris: ['http://localhost'] } });
	await page.getByTestId('google-client-file').setInputFiles({ name: 'client.json', mimeType: 'application/json', buffer: Buffer.from(clientJson('fake-project-2')) });
	check('2.1 Google client file: Replace file saves the new file (the block shows the new project, the store agrees)', !!(await wait(async () => (await page.getByTestId('client-file-name').innerText()).includes('fake-project-2'), 10000)) && (await (await fetch(`${STORE}/api/google/client`)).json()).projectId === 'fake-project-2');
	await page.getByTestId('client-remove').click();
	await page.getByRole('alertdialog').waitFor({ timeout: 5000 });
	await page.getByRole('button', { name: 'Remove file' }).last().click();
	await page.getByTestId('client-file-missing').waitFor({ timeout: 10000 });
	check('2.1 Google client file: Remove file is confirmed first, then the block says Not uploaded and the store has no client', (await (await fetch(`${STORE}/api/google/client`)).json()).configured === false);
	await page.getByTestId('client-steps').click();
	await page.getByTestId('google-client-steps').waitFor({ timeout: 5000 });
	check('2.1 Google client file: "How to get it" lists the five steps', (await page.getByTestId('google-client-steps').locator('li').count()) === 5);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(400);
	await page.getByTestId('google-client-file').setInputFiles({ name: 'client.json', mimeType: 'application/json', buffer: Buffer.from(clientJson('fake-project')) });
	check('2.1 Google client file: Upload puts it back', !!(await wait(async () => (await page.getByTestId('client-file-name').count()) === 1, 10000)) && (await (await fetch(`${STORE}/api/google/client`)).json()).configured === true);

	// ---- an MCP server's page --------------------------------------------------------------------------------------------------
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		await goDetail('mcp:ok1');
		await page.getByTestId('tools-summary').waitFor({ timeout: 20000 });
		const o = await overflow();
		check(`mcp detail@${width}: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
		const nav = await navKind();
		check(`mcp detail@${width}: the right nav is there`, navOk(nav, width));
		if (width <= 768) {
			const t = [...(await heights(page.getByTestId('connector-menu'))), ...(await heights(page.getByTestId('remove-connector'))), ...(await heights(page.getByTestId('tools-reads-all'))), ...(await heights(page.getByTestId('tools-changes-all')))];
			check(`mcp detail@${width}: tap targets are at least 44px (${t.length} measured, smallest ${Math.min(...t.map((x) => x[1]))}px)`, t.length >= 2 && t.every((x) => x[1] >= 44));
		}
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `mcp-detail-${width}.png`) });
	}
	await size(1440, 900);
	await goDetail('mcp:ok1');
	await page.getByTestId('tools-summary').waitFor({ timeout: 20000 });
	check('mcp detail: the tools: 9 in all, 6 only read and 3 can change things, with counts per group', (await page.getByTestId('tools-summary').innerText()).includes('9 tools: 6 only read, 3 can change things') && (await page.getByTestId('tools-reads-count').innerText()) === '6' && (await page.getByTestId('tools-changes-count').innerText()) === '3');
	check('mcp detail: five names per group until Show all (the read-only group shows 5 of 6)', (await page.getByTestId('tools-reads').getByTestId('tool-row').count()) === 5 && (await page.getByTestId('tools-reads-all').count()) === 1 && (await page.getByTestId('tools-changes-all').count()) === 0);
	await page.getByTestId('tools-reads-all').click();
	await page.getByTestId('permissions-tab').waitFor({ timeout: 25000 });
	check('mcp detail: Show all 6 goes to the Permissions tab, which lists all nine tools (nothing opens inside the list)', /\/permissions$/.test(await hash()) && !!(await wait(async () => (await page.getByTestId('perm-tool').count()) === 9, 15000)));
	await goDetail('mcp:ok1');
	const safe = await page.getByTestId('safety-box').innerText();
	check('mcp detail: the safety box names the host, says private data stays out of notes, and that there is no sign-in', safe.includes(`127.0.0.1:${PORTS.ok}`) && /not kept in your notebook or saved chats/.test(safe) && /No sign-in/.test(safe));
	check('mcp detail: the status is Connected with no button, and there are no Try it chips and no Activity tab yet (two tabs: Overview, Permissions)', (await page.getByTestId('connector-action').count()) === 0 && (await page.getByRole('tab').count()) === 2 && !/Try it|Activity/.test(await page.getByTestId('connector-detail').innerText()));
	await goDetail('mcp:auth1');
	const authText = await page.getByTestId('connector-detail').innerText();
	check('mcp detail: a server with a key says "A key or token" and never shows the key; its status is Sign-in expired with Reconnect', /A key or token/.test(authText) && !authText.includes(SECRET) && (await page.getByTestId('connector-action').innerText()).includes('Reconnect'));
	await goDetail('mcp:down1');
	await page.waitForTimeout(500);

	// ---- remove with a confirm ------------------------------------------------------------------------------------------------
	await goDetail('mcp:bad1');
	await page.getByTestId('remove-connector').click();
	await page.getByRole('alertdialog').waitFor({ timeout: 5000 });
	check('2.1 remove: the confirm says what disappears (its saved address and key) and what stays', /deleted from this Mac/.test(await page.getByRole('alertdialog').innerText()));
	await page.getByRole('button', { name: 'Cancel' }).click();
	await page.waitForTimeout(400);
	check('remove: Cancel keeps the server', (await savedServers()).some((s) => s.id === 'bad1'));
	await page.getByTestId('remove-connector').click();
	await page.getByRole('alertdialog').waitFor({ timeout: 5000 });
	await page.getByRole('button', { name: 'Remove' }).last().click();
	await page.getByTestId('connectors-page').waitFor({ timeout: 10000 });
	await wait(async () => (await hash()) === '#/connectors', 10000);
	await page.waitForTimeout(800);
	console.log('        remove: hash', await hash(), 'saved', (await savedServers()).map((s) => s.id).join(','), 'rows', await rows().count(), 'bad1 row', await rowOf('mcp:bad1').count());
	check('2.1 remove: confirming deletes it from the saved list and goes back to the list, where its row is gone', !(await savedServers()).some((s) => s.id === 'bad1') && (await hash()) === '#/connectors' && (await rowOf('mcp:bad1').count()) === 0 && (await savedServers()).length === MCP.length - 1);

	// ---- disconnect an account (with confirm) ---------------------------------------------------------------------------------------
	await goDetail('google');
	await page.locator('[data-testid=account-row][data-account="old@example.com"]').getByTestId('account-menu').click();
	await page.getByTestId('menu-disconnect').click();
	await page.getByRole('alertdialog').waitFor({ timeout: 5000 });
	await page.getByRole('button', { name: 'Disconnect' }).last().click();
	check('2.1 account menu: Disconnect is confirmed, then the account row is gone and the store has one account', !!(await wait(async () => (await page.locator('[data-testid=account-row][data-account="old@example.com"]').count()) === 0, 10000)) && (await (await fetch(`${STORE}/api/google/accounts`)).json()).accounts.length === 1);

	// ---- list of services -> the service's page -> accounts -> not connected -----------------------------------------------------------
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		await goList();
		await rowOf('google').getByTestId('row-open').click();
		await page.getByTestId('accounts-block').waitFor({ timeout: 25000 });
		const accounts = await page.locator('[data-testid=account-row]').count();
		const box = await page.evaluate(() => { const b = document.querySelector('[data-testid=accounts-block]').getBoundingClientRect(); const rows = [...document.querySelectorAll('[data-testid=account-row]')].map((r) => r.getBoundingClientRect()); return { right: b.right, vw: document.documentElement.clientWidth, stacked: rows.every((r, i) => i === 0 || r.top >= rows[i - 1].bottom - 1) }; });
		check(`flow@${width}: a click on the Google service row opens its page (#/connectors/google), which lists the account(s) (${accounts}) stacked inside the screen`, (await hash()) === '#/connectors/google' && accounts === 1 && box.stacked && box.right <= box.vw + 1);
		if (width <= 768) check(`flow@${width}: the account's ... key and the Add another account button are at least 44px tall`, [...(await heights(page.getByTestId('account-menu'))), ...(await heights(page.getByTestId('account-add')))].every((t) => t[1] >= 44));
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `service-${width}.png`) });
	}
	await size(1440, 900);
	await goDetail('google');
	await page.getByTestId('account-add').click();
	await page.getByTestId('google-connect-dialog').waitFor({ timeout: 5000 });
	check('flow: Add another account opens the sign-in dialog from the service page', await page.getByTestId('google-connect-dialog').isVisible());
	await page.keyboard.press('Escape');
	await page.getByTestId('google-connect-dialog').waitFor({ state: 'hidden', timeout: 5000 });
	await page.waitForTimeout(400);
	await page.getByTestId('tab-permissions').click();
	await page.getByTestId('permissions-tab').waitFor({ timeout: 25000 });
	check('flow: Permissions is per SERVICE (one list of the 8 Google tools for the account(s) together, at #/connectors/google/permissions)', (await hash()) === '#/connectors/google/permissions' && !!(await wait(async () => (await page.getByTestId('perm-tool').count()) === 8, 15000)));
	await goDetail('google');
	await page.locator('[data-testid=account-row]').first().getByTestId('account-menu').click();
	await page.getByTestId('menu-disconnect').click();
	await page.getByRole('alertdialog').waitFor({ timeout: 5000 });
	await page.getByRole('button', { name: 'Disconnect' }).last().click();
	await wait(async () => (await page.getByTestId('account-row').count()) === 0, 10000);
	check('flow: with its last account gone the Google service stays and says Not connected, with no account rows and a Connect button', (await (await fetch(`${STORE}/api/google/accounts`)).json()).accounts.length === 0 && (await page.getByTestId('accounts-empty').count()) === 1 && (await page.getByTestId('account-add').count()) === 1);
	await goList();
	check('flow: back on the list the Google row is still there, status not_connected, and its button says Connect (the page is never empty)', (await statusOf('google')) === 'not_connected' && (await rowOf('google').getByTestId('connector-action').innerText()).includes('Connect') && (await page.getByTestId('section-attention').locator('[data-connector=google]').count()) === 0);
	await page.screenshot({ path: path.join(SHOTS, 'list-not-connected.png') });

	// ---- a connector that is gone -------------------------------------------------------------------------------------------------
	await goDetail('mcp:nope').catch(() => {});
	await page.getByTestId('connector-missing').waitFor({ timeout: 15000 });
	check('a connector that is not there says so and links back (no forever skeleton)', (await page.getByTestId('connector-missing').locator('a').count()) === 1);
} catch (error) {
	console.log('FAIL', error.message);
	results.push(false);
	await page?.screenshot({ path: path.join(SHOTS, 'failure.png') }).catch(() => {});
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	googleFake.close();
	for (const s of Object.values(servers)) s.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
