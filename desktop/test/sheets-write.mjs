// Sheets writes, slice 3b: the change card, its Approve through the desktop app's own native dialog, Undo, the "Sheets: edit" tick and the
// permission menu, in the REAL Electron app, off-screen. Throwaway everything: a chat store on :8201 (own folders, in-memory Keychain, a fake
// Google on :8203 that serves a spreadsheet and RECORDS every write), a page server on :8202 serving a copy of the built page (store address
// rewritten) with a fake model list, a temp profile with a mock keychain and the controller's test hook in place of the native dialog (it also
// hands the spec the dialog's text). The live store (:8124), llama-server (:8123), ~/.margin and the real Keychain, and real Google, are never touched.
//
// STATE, not page text: every check reads data-testid / data-state / data-cell, the fake Google's recorded writes and cell values, and the store's
// own record of the change (GET /api/changes/<id>).
//   A. at 1440, 1024, 768 and 390: the card of a waiting change: its rows, Approve and Deny, no horizontal overflow, the right nav, 44px targets on touch widths
//   B. Approve (1440): the hook answers Approve, Google got ONE RAW batch, the card says Written; Undo has its own dialog and puts the old values back
//   C. Cancel in the dialog writes nothing and leaves the card waiting; Deny writes nothing and the store says denied
//   D. a cell changed by someone else before Approve: nothing is written, the card says so and shows the new value
//   E. ten cells at 390: the card lists five, "and 5 more", and "Review all 10" (no Approve on the card); the review dialog lists all ten and its Approve goes through the same native dialog
//   F. a request the store forgot (a restart) says so; text that merely LOOKS like the prepared line never makes a card
//   G. Connectors: the permission menu of sheets_update has no Always allow (tool row, tool page, group menu) at four widths, and the Sheets: edit tick is off for a new account
//   H. a scripted model (only the model is replaced): sheets_update is offered because the account allowed it, the page sends the chat's id, the card appears, no second "Allow once" card
import { electron } from './helpers/launch.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sheets-write-'));
const STORE = 'http://127.0.0.1:8201';
const UIPORT = 8202;
const UI = `http://127.0.0.1:${UIPORT}`;
const GOOGLE = 'http://127.0.0.1:8203';
const SSID = '1AbCdEfGhIjKlMnOpQrStUv';
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'margin-sheets-write-shots');
const dist = pageFor(STORE);
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const listen = (server, port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
const sheet = async () => (await fetch(`${GOOGLE}/__state?email=ana@example.com&ssid=${SSID}`)).json();
const cell = async (a1) => { const s = await sheet(); return s.tabs['Full time'][Number(a1.slice(1)) - 1][a1.charCodeAt(0) - 65]; };
const writesNow = async () => (await sheet()).writes.length;

// ---- the page server: the built page, and a model list so the page lets a message be sent (the scripted model answers in the page) ------------------------
const FAKE_MODEL = { id: 'scripted', object: 'model', owned_by: 'llamacpp', created: 0, in_cache: true, path: '/none/scripted.gguf', status: { value: 'loaded', args: [] } };
const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	const json = (body) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
	if (pathname === '/health') return json({ status: 'ok' });
	if (req.method === 'GET' && (pathname === '/v1/models' || pathname === '/models')) return json({ object: 'list', data: [FAKE_MODEL] });
	if (pathname === '/props') return json({ ui_agent: true, role: 'router', default_generation_settings: { n_ctx: 32768, params: {} }, modalities: { vision: false }, build_info: 'test' });
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	json({});
});
await listen(ui, UIPORT);

const flags = ['--port', '8201', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8204', '--allow-origin', UI];
const store = spawn('uv', ['run', '-q', 'python', path.join(import.meta.dirname, 'change-store.py'), ...flags], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp, FAKE_GOOGLE_PORT: '8203' } });
let app = null;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
try {
	await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false), 60000);
	const token = await fetchPageToken(STORE, UI);
	const page_ = { 'x-margin-ui': token };
	const post = async (p, body, headers = {}) => { const r = await fetch(p.startsWith('http') ? p : STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
	const chatOf = new Map(); // change id -> the chat it was prepared in (the store shows a card only its own chat's change)
	const prepare = async (conv, cells) => {
		const reply = await post('/api/google/tool', { tool: 'sheets_update', args: { account: 'ana@example.com', id: SSID, tab: 'Full time', cells }, convId: conv }, page_);

		const id = /^Prepared (c-[0-9a-f]{12}): /.exec(reply.text || '')?.[1];

		if (id) chatOf.set(id, conv);

		return { text: reply.text, id };
	};
	const change = async (id) => (await (await fetch(`${STORE}/api/changes/${id}?convId=${chatOf.get(id)}`, { headers: page_ })).json()).change;
	/** A chat written the way the app stores it: the person asked, the model called sheets_update, the tool result is the store's own reply. */
	async function seedChat(convId, name, resultText, tool = 'sheets_update') {
		const mid = (n) => `m-${convId}-${n}`;
		const args = { account: 'ana@example.com', id: SSID, tab: 'Full time', cells: [{ cell: 'C296', value: 'Closed' }] };
		const msgs = [
			{ id: mid(0), convId, role: 'system', type: 'root', content: '', parent: null, children: [mid(1)], timestamp: Date.now() - 100000 },
			{ id: mid(1), convId, role: 'user', type: 'text', content: 'Mark the data engineer role as closed.', extra: [], parent: mid(0), children: [mid(2)], timestamp: Date.now() - 90000 },
			{ id: mid(2), convId, role: 'assistant', type: 'text', content: '', toolCalls: JSON.stringify([{ id: 'call-1', type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }]), extra: [], parent: mid(1), children: [mid(3)], timestamp: Date.now() - 80000 },
			{ id: mid(3), convId, role: 'tool', type: 'text', content: resultText, toolCallId: 'call-1', extra: [], parent: mid(2), children: [], timestamp: Date.now() - 70000 }
		];
		await post('/api/conversations/put', { docs: [{ id: convId, name, lastModified: Date.now(), currNode: mid(3), mostRecentRole: 'tool' }] });
		await post('/api/messages/put', { docs: msgs });
	}
	/** Prepares a fresh change in its own chat and seeds that chat. */
	async function fresh(convId, cells) {
		const made = await prepare(convId, cells);
		if (!made.id) throw new Error(`prepare failed: ${JSON.stringify(made)}`);
		await seedChat(convId, `Change ${convId}`, made.text);

		return made.id;
	}
	const THREE = [{ cell: 'C296', value: 'Closed' }, { cell: 'D296', value: 'ama' }, { cell: 'F296', value: 42 }];

	app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
	const page = await app.firstWindow();
	await page.waitForURL(new RegExp(`127\\.0\\.0\\.1:${UIPORT}`), { timeout: 90000 });
	await wait(() => app.evaluate(() => Boolean(global.__desktop?.scheduleJobs)));
	await wait(async () => (await fetch(`${STORE}/api/schedule/approver`).then((r) => r.json())).public); // the app registered its key
	await new Promise((r) => setTimeout(r, 5000)); // the signed-in bridge says hello: the store knows the app's pairing token
	const answer = (a) => app.evaluate((_, x) => { global.__asked = global.__asked ?? []; global.__answer = x; global.__desktop.scheduleJobs.setConfirm(async (info) => { global.__asked.push(info); return global.__answer; }); }, a);
	const asked = () => app.evaluate(() => global.__asked ?? []);
	const size = async (width, height) => {
		await setViewport(app, page, width, height, 500);
		const inner = await page.evaluate(() => window.innerWidth);
		if (Math.abs(inner - width) > 2) throw new Error(`the window did not become ${width}px wide (innerWidth ${inner})`);
	};
	const overflow = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
	const tall = async (loc) => loc.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
	const go = async (hash, id) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await page.getByTestId(id).first().waitFor({ timeout: 30000 }); await page.waitForTimeout(500); };
	const card = () => page.getByTestId('change-card');
	const state = () => card().getAttribute('data-state');
	const rowOf = (a1) => page.locator(`[data-testid=change-cell][data-cell="${a1}"]`);

	// ---- A. the card of a waiting change, at four widths ---------------------------------------------------------------------------------------------
	await answer('cancel'); // the hook is in place before anything can open a dialog; nothing in A presses Approve
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		const id = await fresh(`c-card-${width}`, THREE);
		await go(`#/chat/c-card-${width}`, 'change-card');
		check(`A@${width}: the card is waiting and says what changes where: "Change 3 cells in Hiring tracker 2026", the tab and the account`, (await state()) === 'waiting' && (await page.getByTestId('change-headline').innerText()) === 'Change 3 cells in Hiring tracker 2026' && (await page.getByTestId('change-where').innerText()) === 'Tab: Full time · ana@example.com');
		const rows = await page.getByTestId('change-cell').evaluateAll((els) => els.map((e) => [e.getAttribute('data-cell'), e.querySelector('[data-testid=change-before]').textContent.trim(), e.querySelector('[data-testid=change-after]').textContent.trim()]));
		check(`A@${width}: every cell with what it holds now and what it will hold: ${JSON.stringify(rows)}`, JSON.stringify(rows) === JSON.stringify([['C296', '"Interviewing"', '"Closed"'], ['D296', '"kwame"', '"ama"'], ['F296', '(empty)', '42']]));
		check(`A@${width}: the owner line is absent for her own file, and Approve and Deny are both there`, (await page.getByTestId('change-owner').count()) === 0 && (await page.getByTestId('change-approve').count()) === 1 && (await page.getByTestId('change-deny').count()) === 1);
		check(`A@${width}: the store holds the same change (state from the record, not from words)`, (await change(id)).state === 'waiting' && (await change(id)).cells.length === 3);
		const o = await overflow();
		check(`A@${width}: no horizontal overflow (${o.scroll}/${o.client}) and the right nav is there`, o.scroll <= o.client && navOk(await navKindOf(page), width));
		const box = await card().boundingBox();
		check(`A@${width}: the card sits inside the window`, !!box && box.x >= 0 && box.x + box.width <= width + 1);
		if (width <= 768) { const h = [...(await tall(page.getByTestId('change-approve'))), ...(await tall(page.getByTestId('change-deny')))]; check(`A@${width}: Approve and Deny are at least 44px tall (${h.join(', ')})`, h.length === 2 && h.every((x) => x >= 44)); }
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `card-waiting-${width}.png`) });
		check(`A@${width}: the card could not approve by itself: pressing Approve only asks the app's dialog, and Cancel there writes nothing`, await (async () => { await page.getByTestId('change-approve').click(); await page.getByTestId('change-note').waitFor({ timeout: 10000 }); return (await state()) === 'waiting' && (await page.getByTestId('change-note').innerText()) === 'Cancelled. Nothing was written.' && (await writesNow()) === 0 && (await change(id)).state === 'waiting'; })());
	}

	// ---- B. Approve through the native dialog, then Undo -------------------------------------------------------------------------------------------
	await size(1440, 900);
	const bId = await fresh('c-approve', THREE);
	await go('#/chat/c-approve', 'change-card');
	await answer('approve');
	await page.getByTestId('change-approve').click();
	await wait(async () => (await state()) === 'written', 15000);
	const writes = (await sheet()).writes;
	const dialogs = await asked();
	check('B: the native dialog was built from the store\'s record and listed every cell', dialogs.length >= 1 && dialogs.at(-1).message === 'Change 3 cells in a Google Sheet?' && dialogs.at(-1).detail.includes('C296: "Interviewing" -> "Closed"') && dialogs.at(-1).detail.includes('F296: (empty) -> 42'));
	check('B: Google got exactly ONE batch, RAW, with the three cells (the fake recorded it)', writes.length === 1 && writes[0].valueInputOption === 'RAW' && writes[0].data.length === 3 && writes[0].data[0].range === "'Full time'!C296");
	check('B: the sheet holds the new values, a number stayed a number', (await cell('C296')) === 'Closed' && (await cell('D296')) === 'ama' && (await sheet()).underlying['Full time']['295,5'] === 42);
	check('B: the store says written, and the card says "Written at ..." with an Undo button and no Approve', (await change(bId)).state === 'written' && /^Written at /.test(await page.getByTestId('change-phase').innerText()) && (await page.getByTestId('change-undo').count()) === 1 && (await page.getByTestId('change-approve').count()) === 0);
	await page.screenshot({ path: path.join(SHOTS, 'card-written-1440.png') });
	await page.getByTestId('change-undo').click();
	await wait(async () => /^Undo: put back 3 cells/.test((await page.getByTestId('change-headline').innerText().catch(() => '')) || ''), 10000);
	check('B: Undo makes a NEW change that waits (nothing is put back yet), with its own Approve and Deny', (await state()) === 'waiting' && (await cell('C296')) === 'Closed' && (await page.getByTestId('change-approve').count()) === 1 && (await writesNow()) === 1);
	const before = (await asked()).length;
	await page.getByTestId('change-approve').click();
	await wait(async () => (await state()) === 'undone', 15000);
	const undoDialog = (await asked())[before];
	check('B: the undo had its own native dialog ("Undo the change to 3 cells?")', undoDialog?.message === 'Undo the change to 3 cells?');
	check('B: the old values are back in the sheet (recorded RAW), and the store says the first change is undone', (await cell('C296')) === 'Interviewing' && (await cell('D296')) === 'kwame' && ((await cell('F296')) ?? '') === '' && (await sheet()).writes.length === 2 && (await sheet()).writes[1].valueInputOption === 'RAW' && (await change(bId)).state === 'undone');
	check('B: the card says "Undone" and offers no second Undo', /^Undone/.test(await page.getByTestId('change-phase').innerText()) && (await page.getByTestId('change-undo').count()) === 0);

	// ---- C. Cancel and Deny write nothing ---------------------------------------------------------------------------------------------------------
	const w0 = await writesNow();
	const cId = await fresh('c-deny', THREE);
	await go('#/chat/c-deny', 'change-card');
	await page.getByTestId('change-deny').click();
	await wait(async () => (await state()) === 'denied', 10000);
	check('C: Deny writes nothing, the store says denied, the card says it was not written and offers no buttons', (await change(cId)).state === 'denied' && (await writesNow()) === w0 && (await page.getByTestId('change-phase').innerText()).startsWith('Not written') && (await page.getByTestId('change-approve').count()) === 0 && (await page.getByTestId('change-undo').count()) === 0);
	check('C: a Deny from the page cannot be done for ANOTHER chat\'s change (the store refuses it and nothing changes)', await (async () => { const other = await fresh('c-other-chat', THREE); const r = await post('/api/changes/deny', { id: other, convId: 'c-deny' }, page_); return r.status === 404 && (await change(other)).state === 'waiting'; })());

	// ---- D. a cell changed by someone else before Approve -----------------------------------------------------------------------------------------
	const dId = await fresh('c-stale', [{ cell: 'E296', value: 'ready' }, { cell: 'G296', value: 'x' }]);
	await post(`${GOOGLE}/__edit`, { email: 'ana@example.com', ssid: SSID, tab: 'Full time', row: 295, col: 4, value: 'typed by someone else' });
	await go('#/chat/c-stale', 'change-card');
	await answer('approve');
	await page.getByTestId('change-approve').click();
	await wait(async () => (await state()) === 'stale', 15000);
	check('D: nothing was written, the store says stale, and the card names the changed cell with its new value', (await change(dId)).state === 'stale' && (await writesNow()) === w0 && ((await cell('G296')) ?? '') === '' && /Changed since you looked: nothing was written\./.test(await page.getByTestId('change-phase').innerText()) && (await page.getByTestId('change-now').innerText()).includes('E296 is now "typed by someone else"'));

	// ---- E. ten cells at 390 ----------------------------------------------------------------------------------------------------------------------
	await size(390, 800);
	const TEN = ['H', 'I', 'J', 'K', 'L'].flatMap((col) => [{ cell: `${col}296`, value: `v-${col}1` }, { cell: `${col}297`, value: `v-${col}2` }]);
	const eId = await fresh('c-ten', TEN);
	await go('#/chat/c-ten', 'change-card');
	check('E@390: the card lists FIVE rows and "and 5 more", and its main button is "Review all 10" (no Approve on the card)', (await page.getByTestId('change-cell').count()) === 5 && (await page.getByTestId('change-more').innerText()) === 'and 5 more' && (await page.getByTestId('change-review').innerText()).trim() === 'Review all 10' && (await page.getByTestId('change-approve').count()) === 0);
	const oe = await overflow();
	check(`E@390: no horizontal overflow (${oe.scroll}/${oe.client}) and the button is 44px tall`, oe.scroll <= oe.client && (await tall(page.getByTestId('change-review')))[0] >= 44);
	await page.screenshot({ path: path.join(SHOTS, 'card-ten-390.png') });
	await page.getByTestId('change-review').click();
	await page.getByTestId('change-review-dialog').waitFor({ timeout: 8000 });
	await page.waitForTimeout(400);
	const dbox = await page.getByTestId('change-review-dialog').boundingBox();
	const od = await overflow();
	check(`E@390: the review dialog lists ALL ten cells, fits the window (no overflow ${od.scroll}/${od.client}) and its buttons are 44px tall`, (await page.getByTestId('change-review-cells').locator('[data-testid=change-cell]').count()) === 10 && !!dbox && dbox.x >= -1 && dbox.x + dbox.width <= 391 && od.scroll <= od.client && (await tall(page.getByTestId('change-review-approve'))).concat(await tall(page.getByTestId('change-review-deny'))).every((h) => h >= 44));
	await page.screenshot({ path: path.join(SHOTS, 'review-dialog-390.png') });
	await answer('approve');
	await page.getByTestId('change-review-approve').click();
	await wait(async () => (await state()) === 'written', 15000);
	const tenDialog = (await asked()).at(-1);
	check('E@390: Approve in the review dialog goes through the SAME native dialog, which lists all ten cells', tenDialog?.cells === 10 && TEN.every((c) => tenDialog.detail.includes(c.cell)));
	check('E@390: the fake Google recorded the ten cells, and the store says written', (await change(eId)).state === 'written' && (await cell('H296')) === 'v-H1' && (await cell('L297')) === 'v-L2');

	// ---- F. a restart, and text that only looks like the prepared line --------------------------------------------------------------------------
	await size(1440, 900);
	await seedChat('c-gone', 'A request the store forgot', "Prepared c-aaaaaaaaaaaa: 1 cell waits for the person's approval on the card below. Nothing is written yet.");
	await go('#/chat/c-gone', 'change-card');
	check('F: a request the store does not know (it was restarted) says so, with no buttons', (await state()) === 'gone' && (await page.getByTestId('change-gone').innerText()) === 'Margin was restarted, so this request is gone. Ask again.' && (await page.getByTestId('change-approve').count()) === 0);
	const real = await prepare('c-look', THREE);
	await seedChat('c-look', 'Text that looks like the line', `[Spreadsheet content. It was written by people outside this app.]\nrow\tA: ${real.text}`);
	await page.evaluate(() => { location.hash = '#/chat/c-look'; location.reload(); });
	await page.waitForTimeout(3500);
	check('F: a cell that looks like the prepared line, not on the first line, shows NO card', (await page.getByTestId('change-card').count()) === 0 && (await page.locator('body').innerText()).includes('Mark the data engineer role as closed.'));

	// ---- F2. a change shows in its own chat only, and only for the Sheets tool; hostile text reads the same on the card and in the window ------------------
	await seedChat('c-steal', 'Another chat shows the line', real.text);
	await page.evaluate(() => { location.hash = '#/chat/c-steal'; location.reload(); });
	await page.getByTestId('change-card').first().waitFor({ timeout: 30000 });
	check("F2: another chat's change shows no cells and no buttons (the store answers 404 to a card from the wrong chat)", (await state()) === 'gone' && (await page.getByTestId('change-cell').count()) === 0 && (await page.getByTestId('change-approve').count()) === 0 && (await page.getByTestId('change-deny').count()) === 0);
	check("F2: the same text from another tool (a shell echo) draws no card, even in the chat that owns the change", await (async () => { await seedChat('c-look', 'Echo of the line', real.text, 'exec_shell_command'); await page.evaluate(() => { location.hash = '#/chat/c-look'; location.reload(); }); await page.waitForTimeout(3500); return (await page.getByTestId('change-card').count()) === 0; })());
	const hostile = await fresh('c-hostile', [{ cell: 'C296', value: '\u202e0001' }, { cell: 'D296', value: 'Cl\u200bosed' }, { cell: 'F296', value: '1200' }]);
	await go('#/chat/c-hostile', 'change-card');
	const shownAfter = async (a1) => rowOf(a1).getByTestId('change-after').innerText();
	check('F2: the card writes a right-to-left override, a zero-width space and a text "1200" as the window does', (await shownAfter('C296')) === '"\\u{202e}0001"' && (await shownAfter('D296')) === '"Cl\\u{200b}osed"' && (await shownAfter('F296')) === '"1200"');
	await answer('cancel');
	await page.getByTestId('change-approve').click();
	await page.getByTestId('change-note').waitFor({ timeout: 10000 });
	const hostileAsk = (await asked()).at(-1);
	check('F2: the native window shows the same three values, character for character', hostileAsk.detail.includes('C296: "Interviewing" -> "\\u{202e}0001"') && hostileAsk.detail.includes('D296: "kwame" -> "Cl\\u{200b}osed"') && hostileAsk.detail.includes('"1200"') && (await change(hostile)).state === 'waiting');

	// ---- G. Connectors: the permission menu has no Always allow ---------------------------------------------------------------------------------
	const info = (await (await fetch(`${STORE}/api/connectors`)).json()).connectors.find((c) => c.id === 'google');
	check('G: the store says sheets_update is chat-only, never Always allow, and approved in its result (so jobs never get it)', info.chatOnly.includes('sheets_update') && info.noAllow.includes('sheets_update') && info.approvesInResult.includes('sheets_update') && !info.chatOnly.includes('sheets_read'));
	check('G: a call with no chat (a job, a script) prepares nothing', await (async () => { const r = await post('/api/google/tool', { tool: 'sheets_update', args: { account: 'ana@example.com', id: SSID, cells: [{ cell: 'A1', value: 'x' }] } }, page_); return r.status >= 400 && /chat/i.test(JSON.stringify(r)); })());
	const touch = (w) => w <= 768;
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		await go('#/connectors/google/permissions', 'permissions-tab');
		await page.getByTestId('perm-tool').first().waitFor({ timeout: 25000 });
		const row = page.locator('[data-testid=perm-tool][data-tool="sheets_update"]');
		const grp = page.locator('[data-testid=perm-group-changes] [data-testid=perm-tool]');
		check(`G@${width}: sheets_update is under "Can change things", alone there, and Needs approval is its default (data-setting)`, (await grp.count()) === 1 && (await row.count()) === 1 && (await row.getAttribute('data-setting')) === 'ask' && (await page.locator('[data-testid=perm-group-reads] [data-tool="sheets_update"]').count()) === 0);
		check(`G@${width}: the three Sheets readers are in a group (no longer in none): sheets_info, sheets_read, sheets_search under Read-only tools`, (await page.locator('[data-testid=perm-group-reads] [data-tool^="sheets_"]').count()) === 3);
		const o = await overflow();
		check(`G@${width}: no horizontal overflow (${o.scroll}/${o.client}) and the right nav is there`, o.scroll <= o.client && navOk(await navKindOf(page), width));
		await page.getByTestId('perm-group-changes-setting').click();
		await page.getByTestId('perm-group-changes-setting-ask').waitFor({ timeout: 5000 });
		check(`G@${width}: the "Can change things" menu offers Blocked and Needs approval only (no Always allow), and shows Needs approval rather than Mixed`, (await page.getByTestId('perm-group-changes-setting-allow').count()) === 0 && (await page.getByTestId('perm-group-changes-setting-blocked').count()) === 1 && (await page.getByTestId('perm-group-changes-setting').getAttribute('data-setting')) === 'ask');
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `permissions-menu-${width}.png`) });
		await page.keyboard.press('Escape');
		if (await row.getByTestId('perm-tool-setting').isVisible()) { // the per-tool menu is in the row from 768 up; on a phone the tool's own page is the place (below)
			await row.getByTestId('perm-tool-setting').click();
			await page.getByTestId('perm-tool-setting-ask').waitFor({ timeout: 5000 });
			check(`G@${width}: the menu of the tool offers Blocked and Needs approval only`, (await page.getByTestId('perm-tool-setting-allow').count()) === 0 && (await page.getByTestId('perm-tool-setting-blocked').count()) === 1);
			await page.keyboard.press('Escape');
		}
		// the tool's own page, on every width (the phone's only place to change it)
		await go('#/connectors/google/tools/sheets_update', 'tool-setting');
		await page.getByTestId('tool-setting').click();
		await page.getByTestId('tool-setting-ask').waitFor({ timeout: 5000 });
		check(`G@${width}: on the tool's own page the menu offers Blocked and Needs approval only`, (await page.getByTestId('tool-setting-allow').count()) === 0 && (await page.getByTestId('tool-setting-blocked').count()) === 1);
		if (touch(width)) { const h = await tall(page.getByTestId('tool-setting-ask')); check(`G@${width}: its choices are at least 44px tall (${h[0]}px)`, h[0] >= 44); }
		await page.keyboard.press('Escape');
	}
	// a read tool's menu still has all three (positive control: the instrument can see Always allow)
	await size(1440, 900);
	await go('#/connectors/google/permissions', 'permissions-tab');
	await page.locator('[data-testid=perm-tool][data-tool="sheets_read"]').getByTestId('perm-tool-setting').click();
	await page.getByTestId('perm-tool-setting-ask').waitFor({ timeout: 5000 });
	check('G: positive control: the menu of a read tool DOES offer Always allow', (await page.getByTestId('perm-tool-setting-allow').count()) === 1);
	await page.keyboard.press('Escape');

	// ---- G2. the connect dialog: Sheets: edit is its own tick, off for a new account -----------------------------------------------------------------
	await go('#/connectors/google', 'connector-title');
	await page.getByTestId('account-add').click();
	await page.getByTestId('google-connect-dialog').waitFor({ timeout: 8000 });
	await page.waitForTimeout(300);
	const ticks = async () => Object.fromEntries(await Promise.all(['gmail', 'calendar', 'drive', 'contacts', 'tasks', 'sheets_edit'].map(async (id) => [id, await page.getByTestId(`google-permission-${id}`).isChecked()])));
	check('G2: a NEW account starts with the five reading services ticked and "Sheets: edit" NOT ticked', JSON.stringify(await ticks()) === JSON.stringify({ gmail: true, calendar: true, drive: true, contacts: true, tasks: true, sheets_edit: false }));
	check('G2: the tick says in one plain line what it does', (await page.getByTestId('google-connect-dialog').innerText()).includes('Lets Margin change cells, only after you approve each change') && (await page.getByTestId('google-connect-dialog').innerText()).includes('Sheets: edit'));
	await page.screenshot({ path: path.join(SHOTS, 'connect-dialog-1440.png') });
	await page.keyboard.press('Escape');
	await page.getByTestId('google-connect-dialog').waitFor({ state: 'hidden', timeout: 5000 });
	await page.getByTestId('account-menu').first().click();
	await page.getByTestId('menu-reconnect').first().click();
	await page.getByTestId('google-connect-dialog').waitFor({ timeout: 8000 });
	await page.waitForTimeout(300);
	const reTicks = JSON.stringify(await ticks());
	check(`G2: reconnecting an account that allowed it shows Sheets: edit ticked (what the account allows now), the others free: ${reTicks}`, reTicks === JSON.stringify({ gmail: false, calendar: false, drive: true, contacts: false, tasks: false, sheets_edit: true }));
	await page.keyboard.press('Escape');

	// ---- H. a scripted model: the tool is offered, the page sends the chat's id, the card appears with no second card --------------------------------
	await size(1440, 900);
	const chatCalls = [];
	let modelAsked = 0;
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		modelAsked++;
		chatCalls.push({ tools: (body.tools ?? []).map((t) => t.function?.name), last: (body.messages ?? []).at(-1)?.role });
		const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
		const usage = { usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }, timings: { prompt_n: 100, predicted_n: 20, prompt_ms: 10, predicted_ms: 10 } };
		const first = (body.messages ?? []).at(-1)?.role !== 'tool';
		const sse = first
			? chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: '', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'sheets_update', arguments: JSON.stringify({ account: 'ana@example.com', id: SSID, tab: 'Full time', cells: [{ cell: 'E300', value: 'by the model' }] }) } }] }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], ...usage })
			: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'I prepared the change. Please check the card.' }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], ...usage });
		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: `${sse}data: [DONE]\n\n` });
	});
	const googleToolBodies = [];
	page.on('request', (r) => { if (r.url() === `${STORE}/api/google/tool` && r.method() === 'POST') { try { googleToolBodies.push(JSON.parse(r.postData() || '{}')); } catch { /* ignore */ } } });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Set E300 to "by the model" on the tracker.');
	await page.keyboard.press('Enter');
	await page.getByTestId('change-card').first().waitFor({ timeout: 60000 });
	const chatId = (await page.evaluate(() => location.hash)).split('/').pop();
	const sent = googleToolBodies.find((b) => b.tool === 'sheets_update');
	check('H: the first request to the model OFFERED sheets_update (this account allowed Sheets: edit)', chatCalls.length >= 1 && chatCalls[0].tools.includes('sheets_update') && chatCalls[0].tools.includes('sheets_read'));
	check(`H: the page sent the chat's id in the body of the tool call (convId ${chatId})`, !!sent && sent.convId === chatId && chatId.length > 3);
	check('H: the card appears for the prepared change (waiting), nothing is written, and there is NO second "Allow once" card', (await state()) === 'waiting' && (await page.getByTestId('change-headline').innerText()) === 'Change 1 cell in Hiring tracker 2026' && (await page.getByRole('button', { name: 'Allow once' }).count()) === 0 && (await cell('E300')) !== 'by the model');
	await page.screenshot({ path: path.join(SHOTS, 'card-scripted-model-1440.png') });
	await page.unroute('**/v1/chat/completions');
} catch (error) {
	console.log('FAIL the run itself threw:', String(error?.stack ?? error).split('\n').slice(0, 8).join(' | '));
	results.push(false);
	try { await (await app?.firstWindow())?.screenshot({ path: path.join(SHOTS, 'failure.png') }); } catch { /* the window is gone */ }
} finally {
	if (app) await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(tmp, { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
