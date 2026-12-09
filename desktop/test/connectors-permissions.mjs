// The Permissions tab of a connector (/connectors/<id>/permissions) and one tool's page (/connectors/<id>/tools/<name>) in the REAL Electron app,
// off-screen, against a THROWAWAY chat store (:8181) with a fake Google (in-memory Keychain) and a fake MCP server (:8191) on 127.0.0.1, and this
// worktree's UI build made with the throwaway store baked in:
//   (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8181 npm run build)
// The live store (:8124), llama-server (:8123), ~/.margin and ~/Library/Application Support/Margin* are never touched: temp profile, temp store
// folder, a page server on :8182 that answers /health and serves dist.
//
// STATE, not page text: every check reads data-testid / data-setting / data-tool, and the store's own answer. The flow (1440): a group menu sets every tool
// in the group, one tool differs so its group says "Mixed", the settings are in the store (and on disk) and survive a reload, a tool's own page opens
// from its chevron and Back returns, and a Blocked tool is gone from the app's tool list (Settings > Tools) while the others stay.
// At 1440, 1024, 768 and 390: no horizontal overflow, the right nav, touch targets of 44px at 768 and 390, and the tool rows and group menus present.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'connperm-'));
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'margin-connperm-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const STORE = 'http://127.0.0.1:8181';
const UIPORT = 8182;
const UI = `http://127.0.0.1:${UIPORT}`;
const GOOGLE_PORT = 8196;
const MCP_PORT = 8191;
const NEEDLE = 'header-needle-value-8191';
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const listen = (server, port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => resolve(b)); });

// ---- the fakes ---------------------------------------------------------------------------------------------------------------
const tool = (name, description, annotations) => ({ name, description, inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'which one' } }, required: ['id'] }, ...(annotations ? { annotations } : {}) });
const TOOLS = [
	tool('find_note', 'Find a note by words in it.', { readOnlyHint: true }),
	tool('read_note', 'Read one note in full, by its id.', { readOnlyHint: true }),
	tool('list_notes', 'List the newest notes.', { readOnlyHint: true, destructiveHint: false }),
	tool('write_note', 'Write a new note or replace one.', { readOnlyHint: false }),
	tool('delete_note', 'Delete a note for good.', { destructiveHint: true }),
	tool('mystery_tool', 'Does something. The server gives no hints at all.')
];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'mcp-session-id' };
const mcp = http.createServer(async (req, res) => {
	const body = await readBody(req);
	if (req.method === 'OPTIONS') return res.writeHead(204, CORS).end();
	if (req.method === 'DELETE') return res.writeHead(200, CORS).end();
	if (req.method === 'GET') return res.writeHead(405, CORS).end();
	const message = JSON.parse(body || '{}');
	if (message.id === undefined) return res.writeHead(202, CORS).end();
	const reply = (result) => res.writeHead(200, { ...CORS, 'content-type': 'application/json', 'mcp-session-id': 'sess-1' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
	if (message.method === 'initialize') return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'Fake', version: '1' } });
	if (message.method === 'tools/list') return reply({ tools: TOOLS });
	return res.writeHead(200, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'no' } }));
});
const googleFake = http.createServer(async (req, res) => {
	const body = await readBody(req);
	res.setHeader('content-type', 'application/json');
	if (req.url === '/revoke') return res.writeHead(200).end('{}');
	const fields = new URLSearchParams(body);
	if (req.url === '/token' && fields.get('refresh_token') === 'rt-ana-0001') return res.writeHead(200).end(JSON.stringify({ access_token: 'at-1', expires_in: 3600 }));
	return res.writeHead(400).end(JSON.stringify({ error: 'invalid_grant' }));
});
await listen(googleFake, GOOGLE_PORT);
await listen(mcp, MCP_PORT);

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	// a model server that only says "this app may use tools" (--ui-agent): the app then lists its tools, with no model loaded
	if (pathname === '/props') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ui_agent: true, role: 'router', default_generation_settings: { n_ctx: 4096, params: {} }, modalities: {}, build_info: 'test' }));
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

const MCP_ENTRY = { id: 'ok1', name: 'Notes server', url: `http://127.0.0.1:${MCP_PORT}/mcp`, enabled: true, headers: JSON.stringify({ authorization: `Bearer ${NEEDLE}` }) };
await post('/api/prefs', { key: 'Margin.config', value: JSON.stringify({ theme: 'dark', mcpServers: JSON.stringify([MCP_ENTRY]) }) });
const ID = 'mcp:ok1';
const API = `${STORE}/api/connectors/${encodeURIComponent(ID)}/permissions`;
const detail = async () => (await fetch(API)).json();
const settingsOf = async () => Object.fromEntries((await detail()).tools.map((t) => [t.name, t.setting]));
const onDisk = () => { try { return JSON.parse(fs.readFileSync(path.join(tmp, 'connector-permissions.json'), 'utf8')); } catch { return null; } };

// ---- the store alone: defaults, the page token, validation ---------------------------------------------------------------------
const first = await settingsOf();
check('store: defaults are Always allow for the three reads and Needs approval for the rest (a tool with no hints counts as one that changes things)',
	['find_note', 'read_note', 'list_notes'].every((n) => first[n] === 'allow') && ['write_note', 'delete_note', 'mystery_tool'].every((n) => first[n] === 'ask'));
check('store: a change without the page token is refused', (await fetch(API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tools: { find_note: 'blocked' } }) })).status === 403);
check('store: nothing was saved by that (no tool has an entry of its own)', (await settingsOf()).find_note === 'allow' && Object.keys(onDisk()?.connectors?.['mcp-ok1']?.tools ?? {}).length === 0 && Object.keys(onDisk()?.connectors?.['mcp-ok1']?.groups ?? {}).length === 0);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, MARGIN_TEST_OFFSCREEN: '1', LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
let page;
try {
	page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow, webContents }, [src, a]) => { const w = BrowserWindow.fromWebContents(webContents.getAllWebContents().find((x) => x.getType() === 'window' && x.getURL().startsWith('http://127.0.0.1'))); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => {
		await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height);
		await page.waitForTimeout(500);
		const inner = await page.evaluate(() => window.innerWidth);
		if (Math.abs(inner - width) > 2) throw new Error(`the window did not become ${width}px wide (innerWidth ${inner})`);
	};
	const overflow = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
	const navKind = () => page.evaluate(() => {
		const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
		const sidebar = [...document.querySelectorAll('button, a')].some((e) => shown(e) && e.textContent.trim() === 'Scheduled' && e.getBoundingClientRect().left < 300);
		const menu = [...document.querySelectorAll('button')].some((e) => { const r = e.getBoundingClientRect(); return shown(e) && r.left < 120 && r.top < 260 && r.width >= 24 && r.height >= 24; });
		return { sidebar, menu };
	});
	const navOk = (nav, width) => (width >= 1024 ? nav.sidebar : nav.menu || nav.sidebar);
	const boxes = (locator) => locator.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
	const goPerms = async () => { await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/connectors/${encodeURIComponent(ID)}/permissions`); await page.getByTestId('permissions-tab').waitFor({ timeout: 25000 }); await page.getByTestId('perm-tool').first().waitFor({ timeout: 25000 }); };
	const tool = (name) => page.locator(`[data-testid=perm-tool][data-tool="${name}"]`);
	/** The app's own tool list (Settings > Tools): how many tools its Notes-server group holds, and the words of the group once opened. */
	const toolList = async () => {
		await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
		await page.getByText('Tools', { exact: true }).first().waitFor({ timeout: 40000 });
		await page.getByText('Tools', { exact: true }).first().click();
		const trigger = page.getByTestId('tools-group-trigger').filter({ hasText: /Fake|Notes server/ });
		await trigger.first().waitFor({ timeout: 30000 });
		await wait(async () => /\d+ tool/.test(await trigger.first().innerText()), 10000);
		const label = await trigger.first().innerText();
		await trigger.first().click();
		await page.waitForTimeout(600);
		return { count: Number((label.match(/(\d+) tool/) ?? [])[1] ?? -1), text: await page.evaluate(() => document.body.innerText) };
	};
	const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	// the app's tool list before anything is blocked: all six tools of the server
	await size(1440, 900);
	const before = await toolList();
	check('tool list: before anything is blocked, the app lists all six tools of the server', before.count === 6 && /Delete note/.test(before.text) && /Find note/.test(before.text));
	await shot('tools-list-before');

	// ---- 1440: the flow ----------------------------------------------------------------------------------------------------------
	await size(1440, 900);
	await goPerms();
	check('perms: the explanation line and both groups are there, six tools in all', (await page.getByTestId('permissions-explain').count()) === 1 && (await page.getByTestId('perm-group-reads').count()) === 1 && (await page.getByTestId('perm-group-changes').count()) === 1 && (await page.getByTestId('perm-tool').count()) === 6);
	check('perms: the tools are in the right groups (three read-only, three that can change things)', (await page.locator('[data-testid=perm-group-reads] [data-testid=perm-tool]').count()) === 3 && (await page.locator('[data-testid=perm-group-changes] [data-testid=perm-tool]').count()) === 3);
	check('perms: each setting shows the default (state read from data-setting)', (await tool('find_note').getAttribute('data-setting')) === 'allow' && (await tool('write_note').getAttribute('data-setting')) === 'ask' && (await page.getByTestId('perm-group-reads-setting').getAttribute('data-setting')) === 'allow');
	check('perms: a setting is a word AND a picture (the trigger holds an icon and its words)', (await tool('find_note').getByTestId('perm-tool-setting').locator('svg').count()) >= 1 && /Always allow/.test(await tool('find_note').getByTestId('perm-tool-setting').innerText()));
	await shot('permissions-1440');

	await page.getByTestId('perm-group-changes-setting').click();
	await page.getByTestId('perm-group-changes-setting-blocked').waitFor({ timeout: 5000 });
	check('perms: a group menu offers three choices, each with words (Blocked, Needs approval, Always allow)', (await page.locator('[data-testid^="perm-group-changes-setting-"]').count()) === 3);
	await page.waitForTimeout(500);
	await shot('permissions-group-menu-1440');
	await page.getByTestId('perm-group-changes-setting-blocked').click();
	await wait(async () => (await tool('delete_note').getAttribute('data-setting')) === 'blocked');
	check('perms: Blocked on the group blocks every tool in the group and leaves the other group alone', (await tool('write_note').getAttribute('data-setting')) === 'blocked' && (await tool('mystery_tool').getAttribute('data-setting')) === 'blocked' && (await tool('find_note').getAttribute('data-setting')) === 'allow');
	const stored = await settingsOf();
	check('store: the change is in the store, not only on the page', stored.write_note === 'blocked' && stored.delete_note === 'blocked' && stored.find_note === 'allow');
	check('store: the settings file is on disk and holds only what was changed (a group, no secret)', JSON.stringify(onDisk()?.connectors?.['mcp-ok1']?.groups) === '{"changes":"blocked"}' && !fs.readFileSync(path.join(tmp, 'connector-permissions.json'), 'utf8').includes(NEEDLE));

	await tool('read_note').getByTestId('perm-tool-setting').click();
	await page.getByTestId('perm-tool-setting-ask').click();
	await wait(async () => (await tool('read_note').getAttribute('data-setting')) === 'ask');
	check('perms: one tool can differ, and then its group says Mixed', (await tool('read_note').getAttribute('data-setting')) === 'ask' && (await page.getByTestId('perm-group-reads-setting').getAttribute('data-setting')) === 'mixed' && /Mixed/.test(await page.getByTestId('perm-group-reads-setting').innerText()));
	await shot('permissions-mixed-1440');

	await goPerms(); // a reload
	check('perms: the settings survive a reload (read again from the store)', (await tool('read_note').getAttribute('data-setting')) === 'ask' && (await tool('delete_note').getAttribute('data-setting')) === 'blocked' && (await page.getByTestId('perm-group-reads-setting').getAttribute('data-setting')) === 'mixed');

	// the tool's own page
	await tool('read_note').getByTestId('perm-tool-chevron').click();
	await page.getByTestId('tool-title').waitFor({ timeout: 20000 });
	check('tool page: it opens from the chevron and shows the name, the full text and the inputs (read-only)', (await page.getByTestId('tool-title').innerText()) === 'read_note' && /Read one note in full/.test(await page.getByTestId('tool-description').innerText()) && /"required"/.test(await page.getByTestId('tool-schema').innerText()));
	check('tool page: its setting is the one in the store, and says where the words come from', (await page.getByTestId('tool-setting').getAttribute('data-setting')) === 'ask' && (await page.getByTestId('tool-source').innerText()).includes('Notes server'));
	await shot('tool-detail-1440');
	await page.getByTestId('tool-setting').click();
	await page.getByTestId('tool-setting-allow').click();
	await wait(async () => (await settingsOf()).read_note === 'allow');
	check('tool page: changing the setting there is saved in the store', (await settingsOf()).read_note === 'allow');
	await page.goBack();
	await page.getByTestId('permissions-tab').waitFor({ timeout: 20000 });
	check('tool page: Back returns to the Permissions tab (every step was a navigation)', /\/permissions$/.test(await page.evaluate(() => location.hash)));
	await page.getByTestId('tab-overview').click();
	await page.getByTestId('connector-tools').waitFor({ timeout: 25000 });
	check('overview: "Show all" for a group with more than five goes to Permissions, not an inline list (this server has 3 per group, so the link is absent)', (await page.getByTestId('tools-reads-all').count()) === 0 && (await page.getByTestId('tool-row').count()) === 6);

	// ---- a Blocked tool is gone from the tool list --------------------------------------------------------------------------------
	await post('/api/prefs', { key: 'Margin.config', value: JSON.stringify({ theme: 'dark', mcpServers: JSON.stringify([MCP_ENTRY]) }) });
	await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
	await page.waitForTimeout(3000);
	const after = await toolList();
	check('tool list: after the group of tools that change things is Blocked, they are gone from the list (3 left, none of the blocked ones) and the others stay', after.count === 3 && !/Delete note|Write note|Mystery tool/.test(after.text) && /Find note/.test(after.text) && /Read note/.test(after.text) && /List notes/.test(after.text));
	await shot('tools-list-after');
	await size(1440, 900);

	// ---- the four widths ----------------------------------------------------------------------------------------------------------
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width >= 1024 ? 900 : 844);
		await goPerms();
		const o = await overflow();
		check(`${width}: no horizontal overflow (${o.scroll} <= ${o.client})`, o.scroll <= o.client);
		check(`${width}: the right nav is present`, navOk(await navKind(), width));
		check(`${width}: the tabs, both groups and six tool rows are there`, (await page.getByTestId('tab-permissions').count()) === 1 && (await page.getByTestId('perm-group-reads-setting').count()) === 1 && (await page.getByTestId('perm-tool').count()) === 6);
		const wide = width >= 768;
		check(`${width}: the per-tool menu is ${wide ? 'shown in the row' : 'replaced by a small label under the name (changed on the tool page)'}`, wide ? (await page.getByTestId('perm-tool-setting').first().isVisible()) && !(await page.getByTestId('perm-tool-label').first().isVisible()) : !(await page.getByTestId('perm-tool-setting').first().isVisible()) && (await page.getByTestId('perm-tool-label').first().isVisible()));
		if (width <= 768) {
			const sizes = [...(await boxes(page.getByTestId('tab-permissions'))), ...(await boxes(page.getByTestId('perm-group-reads-setting'))), ...(await boxes(page.getByTestId('perm-tool-open'))), ...(await boxes(page.getByTestId('perm-tool-chevron')))];
			check(`${width}: tap targets are at least 44px tall (${sizes.map((s) => s[1]).join(',')})`, sizes.length > 0 && sizes.every(([w, h]) => h >= 44 && w >= 44 || (h >= 44 && w >= 30)));
			if (wide) { const m = await boxes(page.getByTestId('perm-tool-setting')); check(`${width}: the per-tool menu buttons are at least 44px tall`, m.every(([, h]) => h >= 44)); }
		}
		if (width === 390) {
			const g = (await boxes(page.getByTestId('perm-group-reads-setting')))[0];
			const row = (await boxes(page.getByTestId('perm-tool').first()))[0];
			check('390: the group setting is a full-width menu', g[0] >= row[0] - 4);
			await shot('permissions-390');
			await page.getByTestId('perm-group-reads-setting').click();
			await page.getByTestId('perm-group-reads-setting-allow').waitFor({ timeout: 5000 });
			await page.waitForTimeout(500);
			await shot('permissions-group-menu-390');
			await page.keyboard.press('Escape');
			await page.getByTestId('perm-tool-open').first().click();
			await page.getByTestId('tool-title').waitFor({ timeout: 20000 });
			const t = await overflow();
			check(`390: the tool page has no horizontal overflow (${t.scroll} <= ${t.client})`, t.scroll <= t.client);
			const sm = (await boxes(page.getByTestId('tool-setting')))[0];
			check('390: on the tool page the setting is a full-width menu of at least 44px', sm[1] >= 44 && sm[0] >= 300);
			await shot('tool-detail-390');
		}
		if (width === 1024) await shot('permissions-1024');
	}
} finally {
	await app.close().catch(() => {});
	store.kill();
	googleFake.close();
	mcp.close();
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed} passed, ${failed} failed. Screenshots in ${SHOTS}`);
process.exit(failed ? 1 : 0);
