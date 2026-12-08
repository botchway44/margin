// Answering the model opens a CHAT, never a lone input box. REAL Electron app, THROWAWAY store (:8221), page server (:8222), temp profile.
// The UI must be built with the throwaway store:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8221 npm run build)
// Checks (at 1440 and 390): /tasks/<id> of a task that needs input has NO textarea, one "Answer in chat" button; the click lands in
// the task's own chat (history entry pushed: Back returns to the page) holding the question; a message sent there answers it (task back to
// 'todo' with that comment). A task in review: "Discuss in chat" opens the chat, a plain message leaves it in review, and only after
// "Send my next message back as changes" does a message send it back as changes.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'answer-chat-'));
const STORE = 'http://127.0.0.1:8221';
const UIPORT = 8222;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8221', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8223', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// tasks in the shape the store keeps them (tasks.json): one per run of the test, so each width starts fresh
const now = Math.floor(Date.now() / 1000);
const QUESTION = 'Which address should I use for the invoice?';
const task = (id, title, extra) => ({ id, title, details: '', status: 'input', note: QUESTION, created: now - 500, updated: now - 400, createdBy: 'assistant', source: 'test', job: null, fromJob: null, fromRun: null, log: [], ...extra });
fs.mkdirSync(path.join(tmp, 'schedule'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'schedule', 'tasks.json'), JSON.stringify([
	task('t-00000001', 'Invoice address (1440)'),
	task('t-00000002', 'Invoice address (390)'),
	task('t-00000003', 'Totals check', { status: 'review', note: 'The totals on page 2 add up to 412.' })
]));
const tasks = async () => (await (await fetch(STORE + '/api/tasks')).json()).tasks;
const byId = async (id) => (await tasks()).find((x) => x.id === id);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	const send = async (box, text) => { await box.click(); await box.fill(text); await page.locator('button[type=submit]').click(); }; // a phone's Return adds a line, so the Send button works at every width
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const openPage = async (id) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/tasks/${id}`); await page.getByTestId('task-page').waitFor({ timeout: 20000 }); await page.getByTestId('task-title').waitFor({ timeout: 20000 }); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const [width, id] of [[1440, 't-00000001'], [390, 't-00000002']]) {
		await size(width, 900);
		await openPage(id);
		check(`1@${width}: the page of a task that needs input has no textarea and no text input`, (await page.locator('textarea').count()) === 0 && (await page.locator('[data-testid=task-page] input').count()) === 0);
		check(`1b@${width}: it shows the question and ONE "Answer in chat" button (no "Send answer")`, (await page.getByTestId('task-note').innerText()).includes(QUESTION) && (await page.getByTestId('task-answer-chat').count()) === 1 && (await page.getByRole('button', { name: /send answer/i }).count()) === 0);
		check(`1c@${width}: no horizontal overflow on the page`, await noOverflow());
		if (width === 390) check('1d@390: the button is at least 44px tall', await page.getByTestId('task-answer-chat').evaluate((e) => e.getBoundingClientRect().height >= 44));
		await page.getByTestId('task-answer-chat').click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		check(`2@${width}: it landed in a chat that holds the question and the task card`, Boolean(await wait(async () => (await page.locator('body').innerText()).includes(QUESTION))) && (await page.getByTestId('task-card').count()) === 1);
		check(`2b@${width}: no horizontal overflow in the chat`, await noOverflow());
		await page.goBack();
		check(`2c@${width}: Back returns to the task page`, Boolean(await page.getByTestId('task-page').waitFor({ timeout: 10000 }).then(() => true, () => false)));
		await page.goForward();
		await page.waitForURL(/#\/chat\//, { timeout: 10000 });
		await page.getByTestId('task-card').waitFor({ timeout: 15000 });
		await send(page.getByRole('textbox'), `billing-${width}@example.com`);
		const answered = await wait(async () => { const t = await byId(id); return t && t.status === 'todo' && t.log.some((l) => l.who === 'person' && l.text === `billing-${width}@example.com`); });
		check(`3@${width}: a message in that chat answered the task: back to "todo" with the message as the comment`, Boolean(answered));
	}

	// review: discuss in chat; a plain message does not send it back; the explicit choice does
	await size(1440, 900);
	await openPage('t-00000003');
	check('4: a review task has "Looks good: close it" and "Discuss in chat", and no textarea or "Send back..."', (await page.locator('textarea').count()) === 0 && (await page.getByRole('button', { name: 'Looks good: close it' }).count()) === 1 && (await page.getByTestId('task-discuss-chat').count()) === 1 && (await page.getByRole('button', { name: 'Send back...' }).count()) === 0);
	await page.getByTestId('task-discuss-chat').click();
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	await page.getByTestId('task-card').waitFor({ timeout: 15000 });
	check('4b: the chat shows the review card with both choices', (await page.getByTestId('task-card-done').innerText()).includes('Looks good') && (await page.getByTestId('task-card-sendback').count()) === 1);
	const box2 = page.getByRole('textbox');
	await send(box2, 'Why is it 412?');
	await page.waitForTimeout(3000);
	check('5: a plain message in a review chat does NOT send the task back', (await byId('t-00000003')).status === 'review');
	await page.getByTestId('task-card-sendback').click();
	check('5b: choosing "Send my next message back as changes" says so', (await page.getByTestId('task-card-sendback-hint').count()) === 1);
	await send(box2, 'Please list the pages too.');
	const back = await wait(async () => { const t = await byId('t-00000003'); return t && t.status === 'todo' && t.log.some((l) => l.who === 'person' && l.text === 'Please list the pages too.'); });
	check('5c: the next message went back as changes (status todo, comment on the task)', Boolean(back));
} catch (error) {
	console.log('FAIL', error);
	if (process.env.DEBUG_PAGE) { const w = await app.firstWindow(); console.log('URL', w.url(), (await w.locator('body').innerText()).slice(0, 600), JSON.stringify((await tasks()).map((t) => t.id + t.status))); }
	results.push(false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
