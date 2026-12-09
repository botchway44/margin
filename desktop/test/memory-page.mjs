// The Memory page in the REAL Electron app (memory v2 slice 5), off-screen, against a THROWAWAY chat store (:8301) whose whole data folder (MARGIN_DATA_DIR)
// is a temp folder, and this worktree's UI build (the built page is copied with the store address rewritten: helpers/page.mjs).
// The live store (:8124), llama-server (:8123), ~/.margin and ~/Library/Application Support/Margin* are never touched: temp profile, temp data folder,
// a page server on :8302 that answers /health and serves dist, and a dead model address (:8303).
//
// Seeded the way the app makes its data: the chat names through the store's own table route, two compactions through POST /api/episodes (the node and the
// manifest are made by the store), the scheduled job through POST /api/schedule/create (no chat, so its folder is under me/jobs), and the notes as files
// (the model writes those with its file tools, so a file is the real thing). 60 more chats hold one note each, to prove the list pages at 50.
//
// STATE, not page text: every check reads data-testid / data-* and the files on disk. The flow (1440 and 390): the sidebar has Memory and Cmd+7 opens it,
// the list shows your notes, the job and 50 chats (the rest load on "Load more"), a chat opens its remembered rows and 2 stored parts, a part opens with
// text equal to node-01.md and its exact words equal the transcript, Back walks back one page at a time, and your own rule is edited, saved (file, history
// copy, version check) and refused when the model changed it meanwhile. A private job record never shows. No horizontal overflow, tap targets of 44px at 390.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:8301';
const UIPORT = 8302;
const UI = `http://127.0.0.1:${UIPORT}`;
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-page-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const write = (rel, text) => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const read = (rel) => fs.readFileSync(path.join(tmp, rel), 'utf8');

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
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8301', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8303', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// ---- the data ------------------------------------------------------------------------------------------------------------------
const CHAT = '9ad6d2a6-aaaa-bbbb-cccc-0123456789ab';
const NEEDLE = 'private-mail-body-must-not-show-7731';
await post('/api/conversations/put', { docs: [{ id: CHAT, name: 'Orders system', lastModified: Date.now(), currNode: 'm-1' }] });
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const thread = [
	{ role: 'user', content: "Let's set up the orders database. We decided to use PostgreSQL instead of MongoDB. The budget we agreed is 48,200 cedis.", id: 'u1', timestamp: 1765290000000 },
	{ role: 'assistant', content: 'Running the migration.', id: 'a1', timestamp: 1765290500000, toolCalls: JSON.stringify([call('c1', 'sandbox_run', { command: 'alembic upgrade head' })]) },
	{ role: 'tool', content: 'Running upgrade\nUndefinedColumn: column total of relation orders does not exist\nE-4471 migration 0004 failed', toolCallId: 'c1', id: 't1' },
	{ role: 'user', content: 'From now on keep answers to three bullets.', id: 'u2', timestamp: 1765291200000 }
];
await post('/api/episodes', { convId: CHAT, index: 1, messages: thread, summary: 'The orders database was set up.' });
await post('/api/episodes', { convId: CHAT, index: 2, messages: thread.map((m) => ({ ...m, id: m.id + 'b' })), summary: 'The first migration failed.' });
write(`chats/${CHAT}/rules.md`, 'Three bullets at most.\nAlways show the SQL.\n');
write(`chats/${CHAT}/progress.md`, 'The orders database exists; the first migration failed.\n');
write('me/rules.md', 'Short answers, three bullets at most.\nCall me Kofi.\n');
for (let n = 0; n < 60; n++) write(`chats/extra-${String(n).padStart(2, '0')}/rules.md`, `Rule ${n}.\n`);
const job = (await post('/api/schedule/create', { name: 'Morning inbox', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8 * * *', report: 'always' })).job;
const jobFolder = `me/jobs/${job.id}`;
write(`${jobFolder}/runs/1765290000000.json`, JSON.stringify({ answer: NEEDLE }));
write(`${jobFolder}/notebook/runs.jsonl`, NEEDLE + '\n');
fs.utimesSync(path.join(tmp, 'chats', CHAT), new Date(), new Date(Date.now() + 60000)); // the named chat is the newest, so it is on the first page
const transcript = read(`chats/${CHAT}/episodes/episode-01.transcript.md`);
const nodePage = read(`chats/${CHAT}/episodes/node-01.md`);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_DATA_DIR: tmp } });
try {
	const page = await app.firstWindow();
	const size = (width) => setViewport(app, page, width, 900, 500);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const hash = () => page.evaluate(() => location.hash);
	const go = async (h) => { await page.evaluate((x) => { location.hash = x; location.reload(); }, h); };
	// every button and link the person presses must be at least 44px tall on a phone
	const tall = (testid) => page.getByTestId(testid).first().evaluate((e) => e.getBoundingClientRect().height >= 43.5);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const width of [1440, 390]) {
		await size(width);
		const at = `@${width}`;

		// ---- the list --------------------------------------------------------------------------------------------------------------
		await go('#/memory');
		await page.getByTestId('memory-chat-row').first().waitFor({ timeout: 30000 });
		check(`1${at}: your two notes, and the job that has no chat, are rows`, (await page.getByTestId('memory-about-row').count()) === 2 && (await page.locator(`[data-job="${job.id}"]`).count()) === 1);
		check(`1b${at}: the chats come 50 at a time, and a Load more brings the rest`, (await page.getByTestId('memory-chat-row').count()) === 50 && (await page.getByTestId('memory-chats-load-more').count()) === 1);
		check(`1c${at}: the one named chat is on the first page with its counts, and a chat with no name says it was deleted`, (await page.locator(`[data-chat="${CHAT}"]`).innerText()).includes('Orders system') && (await page.locator(`[data-chat="${CHAT}"]`).innerText()).includes('2 notes, 2 stored parts') && (await page.getByTestId('memory-chat-row').last().innerText()).includes('A chat that was deleted'));
		check(`1d${at}: no run record of a job is anywhere on the page`, !(await page.locator('body').innerText()).includes(NEEDLE));
		check(`1e${at}: no horizontal overflow`, await noOverflow());
		check(`1f${at}: the right nav is there (sidebar from 1024; the menu key below)`, navOk(await navKind(page), width));
		check(`1g${at}: the rows are real buttons, none expands in place`, (await page.locator('[data-testid=memory-page] [aria-expanded]').count()) === 0 && (await page.getByTestId('memory-page').locator('details').count()) === 0);
		if (width === 390) check(`1h${at}: a row, the Load more key and the way back are at least 44px tall`, (await tall('row-open')) && (await tall('memory-chats-load-more')));
		await page.getByTestId('memory-chats-load-more').click();
		check(`1i${at}: Load more brings the other 11 chats, and then the key is gone`, Boolean(await wait(async () => (await page.getByTestId('memory-chat-row').count()) === 61 && (await page.getByTestId('memory-chats-load-more').count()) === 0)));

		// ---- one chat ---------------------------------------------------------------------------------------------------------------
		await page.locator(`[data-chat="${CHAT}"] [data-testid=row-open]`).click();
		await page.getByTestId('memory-chat').waitFor({ timeout: 20000 });
		check(`2${at}: a chat row opened the chat's own page`, (await hash()).includes(`/memory/chat/${CHAT}`));
		await page.getByTestId('memory-part-row').first().waitFor({ timeout: 20000 });
		check(`2b${at}: what is remembered (rules, progress) and 2 stored parts, oldest first`, (await page.getByTestId('memory-note-row').evaluateAll((e) => e.map((x) => x.dataset.key))).join() === 'rules,progress' && (await page.getByTestId('memory-part-row').evaluateAll((e) => e.map((x) => x.dataset.part))).join() === 'n1,n2');
		check(`2c${at}: a stored part row says what it holds in one line and has no id in it`, (await page.getByTestId('memory-part-row').first().innerText()).includes('decision') && !/\bn1\b/.test(await page.getByTestId('memory-part-row').first().innerText()));
		check(`2d${at}: no horizontal overflow`, await noOverflow());
		if (width === 390) check(`2e${at}: the open-chat key and a row are at least 44px tall`, (await tall('memory-open-chat')) && (await tall('row-open')));

		// a remembered note opens as plain text
		await page.locator('[data-testid=memory-note-row][data-key=rules] [data-testid=row-open]').click();
		await page.getByTestId('memory-plain').waitFor({ timeout: 20000 });
		check(`3${at}: a note remembered in the chat is read-only plain text, equal to the file`, (await page.getByTestId('memory-plain').innerText()).trim() === read(`chats/${CHAT}/rules.md`).trim() && (await page.getByTestId('memory-editor').count()) === 0 && (await page.getByTestId('memory-save').count()) === 0);
		await page.goBack();
		await page.getByTestId('memory-part-row').first().waitFor({ timeout: 20000 });

		// ---- one stored part, and its exact words ------------------------------------------------------------------------------------
		await page.locator('[data-part=n1] [data-testid=row-open]').click();
		await page.getByTestId('memory-part-text').waitFor({ timeout: 20000 });
		check(`4${at}: the part page text is the file node-01.md the model reads`, (await page.getByTestId('memory-part-text').innerText()).trim() === nodePage.trim() && (await page.getByTestId('memory-part-text').innerText()).includes('alembic upgrade head'));
		check(`4b${at}: no horizontal overflow, and ONE way on: the exact words`, (await noOverflow()) && (await page.getByTestId('memory-exact-words').count()) === 1);
		if (width === 390) check(`4c${at}: the exact-words key is at least 44px tall`, await tall('memory-exact-words'));
		await page.getByTestId('memory-exact-words').click();
		await page.getByTestId('memory-words-text').waitFor({ timeout: 20000 });
		check(`5${at}: the exact words are the transcript file, word for word`, (await page.getByTestId('memory-words-text').innerText()).trim() === transcript.trim() && (await page.getByTestId('memory-words-text').innerText()).includes('PostgreSQL instead of MongoDB'));
		check(`5b${at}: no horizontal overflow`, await noOverflow());

		// Back walks back one page at a time: words -> part -> chat -> list
		await page.goBack();
		await page.getByTestId('memory-part-text').waitFor({ timeout: 20000 });
		await page.goBack();
		await page.getByTestId('memory-part-row').first().waitFor({ timeout: 20000 });
		await page.goBack();
		await page.getByTestId('memory-chat-row').first().waitFor({ timeout: 20000 });
		check(`6${at}: Back walked words, part, chat, list: each page in turn`, (await hash()).endsWith('/memory'));
	}

	// ---- the sidebar and the shortcut (desktop width) ---------------------------------------------------------------------------------
	await size(1440);
	await go('#/home');
	await page.getByText('Memory').first().waitFor({ timeout: 20000 }).catch(() => {});
	await page.keyboard.press('Meta+7');
	check('7: Cmd+7 opens Memory', Boolean(await wait(async () => (await hash()).endsWith('/memory'))));
	await go('#/home');
	await page.waitForTimeout(1500);
	const spot = await page.evaluate(() => {
		const el = [...document.querySelectorAll('button, a')].find((e) => /^Memory(\s|$)/.test(e.textContent.trim()) && e.getBoundingClientRect().left < 300 && e.getBoundingClientRect().width > 0);
		const r = el?.getBoundingClientRect();
		return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
	});
	if (spot) await page.mouse.click(spot.x, spot.y);
	check('7b: the sidebar has a Memory row that opens it', Boolean(spot) && Boolean(await wait(async () => (await hash()).endsWith('/memory'))));

	// ---- the one editor: your own rule ------------------------------------------------------------------------------------------------
	for (const width of [1440, 390]) {
		await size(width);
		const at = `@${width}`;
		await go('#/memory/about/rules');
		await page.getByTestId('memory-editor').waitFor({ timeout: 20000 });
		check(`8${at}: your rule opens in the editor with its own words and Save is off until something changes`, (await page.getByTestId('memory-editor').inputValue()) === read('me/rules.md') && (await page.getByTestId('memory-save').isDisabled()));
		check(`8b${at}: no horizontal overflow`, await noOverflow());
		if (width === 390) check(`8c${at}: Save is at least 44px tall`, await tall('memory-save'));
		const before = read('me/rules.md');
		const next = `Short answers, three bullets at most.\nCall me Kofi.\nWidth ${width} was here.\n`;
		await page.getByTestId('memory-editor').fill(next);
		check(`8d${at}: a changed note says it is not saved yet and Save turns on`, (await page.getByTestId('memory-count').innerText()).includes('not saved yet') && (await page.getByTestId('memory-save').isEnabled()));
		await page.getByTestId('memory-save').click();
		check(`9${at}: Save wrote the file whole and kept the old text in me/history`, Boolean(await wait(async () => read('me/rules.md') === next)) && fs.readdirSync(path.join(tmp, 'me/history')).some((f) => f.startsWith('rules-') && fs.readFileSync(path.join(tmp, 'me/history', f), 'utf8') === before) && !fs.readdirSync(path.join(tmp, 'me')).some((f) => f.endsWith('.tmp')));
		check(`9b${at}: after Save the box is clean again`, Boolean(await wait(async () => (await page.getByTestId('memory-save').isDisabled()))));

		// the model changes the same file in a chat while the person has it open: the save is refused and nothing is lost
		fs.writeFileSync(path.join(tmp, 'me/rules.md'), next + 'The model added this line.\n');
		await page.getByTestId('memory-editor').fill(next + 'My own late line.\n');
		await page.getByTestId('memory-save').click();
		await page.getByTestId('memory-reload').waitFor({ timeout: 20000 });
		check(`10${at}: a note the model changed meanwhile is refused, says so, and the file is untouched`, (await page.getByTestId('memory-message').innerText()).includes('changed') && read('me/rules.md') === next + 'The model added this line.\n');
		await page.getByTestId('memory-reload').click();
		check(`10b${at}: "Open the new text" shows the model's line`, Boolean(await wait(async () => (await page.getByTestId('memory-editor').inputValue()).includes('The model added this line.'))));
		check(`10c${at}: the person's own late line is kept beside the new text, not thrown away, and can be put back`, (await page.getByTestId('memory-mine-text').innerText()).includes('My own late line.') && (await page.getByTestId('memory-editor').inputValue()).includes('The model added this line.'));
		await page.getByTestId('memory-use-mine').click();
		check(`10d${at}: "Use my words instead" puts them back in the box and the block goes`, (await page.getByTestId('memory-editor').inputValue()).includes('My own late line.') && (await page.getByTestId('memory-mine').count()) === 0);
		fs.writeFileSync(path.join(tmp, 'me/rules.md'), before);

		// leaving with unsaved words asks once
		await page.getByTestId('memory-editor').fill('words that are not saved');
		await page.getByTestId('memory-breadcrumb').getByRole('link', { name: 'Memory' }).click();
		await page.getByTestId('memory-leave').waitFor({ timeout: 10000 });
		check(`11${at}: leaving with unsaved words stays and asks`, (await hash()).includes('/memory/about/rules'));
		await page.getByTestId('memory-leave-anyway').click();
		check(`11b${at}: "Leave without saving" goes to the list and the file is unchanged`, Boolean(await wait(async () => (await hash()).endsWith('/memory'))) && read('me/rules.md') === before);
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
