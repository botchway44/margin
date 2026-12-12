// C-108 follow-up: a catch-up topic that cites a task finished AFTER the catch-up ran still opens, in the REAL Electron app against a
// THROWAWAY store (:8231), page server (:8232) and temp profile and HOME. Home reads only open tasks, so a done task is not in its
// snapshot; the topic must open the task by id and say "gone" only when the id does not exist.
// Seeded in the shape the store keeps (schedule/tasks.json, schedule/catchup.json). Needs the page built with the throwaway store: (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8231 npm run build).
// At 1440 and 390: a topic citing a DONE task opens that task's page (positive control: a topic citing an OPEN task does too), and a topic
// citing an id that does not exist says "gone" and stays on Home. No horizontal overflow.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:8231';
const UI = 'http://127.0.0.1:8232';
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-done-topic-'));
const home = path.join(tmp, 'home');
const sched = path.join(tmp, 'schedule');
const shots = process.env.SHOTS_DIR;
const results = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 25000) => { for (let t = 0; t < ms; t += 200) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

fs.mkdirSync(home, { recursive: true });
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
await new Promise((r) => ui.listen(8232, '127.0.0.1', r));

const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8231', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', sched, '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8243', '--allow-origin', UI], { cwd: storeDir, env: { ...process.env, HOME: home }, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const now = Math.floor(Date.now() / 1000);
const task = (id, title, status) => ({ id, title, details: '', status, note: `${title} note`, created: now - 4000, updated: now - 3900, createdBy: 'assistant', source: '', job: null, fromJob: null, fromRun: null, log: [] });
// the catch-up ran when both tasks were open; "Paid invoice" was finished afterwards, so it is done now
fs.mkdirSync(sched, { recursive: true });
fs.writeFileSync(path.join(sched, 'tasks.json'), JSON.stringify([task('t-aaaa0001', 'Paid invoice', 'done'), task('t-aaaa0002', 'Open invoice', 'todo')]));
const topic = (id, title, source) => ({ id, title, summary: `${title} summary.`, source, created: now - 3600, seen: false });
const seed = () => fs.writeFileSync(path.join(sched, 'catchup.json'), JSON.stringify({ version: 1, runAt: now - 3600, runId: '1', todosAdded: 0, lastTry: null, topics: [
	topic('c-00000001', 'Finished invoice topic', { kind: 'task', id: 't-aaaa0001' }),
	topic('c-00000002', 'Open invoice topic', { kind: 'task', id: 't-aaaa0002' }),
	topic('c-00000003', 'Vanished task topic', { kind: 'task', id: 't-ffffffff' })
] }));
seed();

const app = await electron.launch({ args: [dir, `--user-data-dir=${path.join(tmp, 'profile')}`, '--use-mock-keychain'], env: { ...process.env, HOME: home, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const q = (id) => page.getByTestId(id);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const goHome = async () => { await page.evaluate(() => { location.hash = '#/home'; location.reload(); }); await q('home-header').waitFor({ timeout: 25000 }); await q('topic-card').first().waitFor({ timeout: 25000 }); };
	const card = (text) => q('topic-card').filter({ hasText: text });
	if (process.env.DEBUG_PAGE) { page.on('requestfailed', (r) => console.log('REQFAIL', r.url(), r.failure()?.errorText)); page.on('response', (r) => r.status() >= 400 && console.log('RESP', r.status(), r.url())); }
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const width of [1440, 390]) {
		seed(); // opening a topic marks it seen, so each width starts with all three unseen
		await page.setViewportSize({ width, height: 900 });
		await goHome();
		check(`1@${width}: Home lists the three seeded topics, and no overflow`, (await q('topic-card').count()) === 3 && (await noOverflow()));
		if (shots) await page.screenshot({ path: path.join(shots, `home-${width}.png`) });

		await card('Finished invoice topic').click();
		check(`2@${width}: a topic citing a task finished since opens that task's page`, Boolean(await wait(async () => page.url().endsWith('#/tasks/t-aaaa0001'), 10000)));
		check(`2b@${width}: the page shows the done task, not "gone"`, (await q('task-title').innerText()) === 'Paid invoice' && (await q('task-missing').count()) === 0 && (await noOverflow()));
		if (shots) await page.screenshot({ path: path.join(shots, `done-task-${width}.png`) });

		await goHome();
		await card('Open invoice topic').click();
		check(`3@${width}: positive control: a topic citing an open task opens its page`, Boolean(await wait(async () => page.url().endsWith('#/tasks/t-aaaa0002'), 10000)) && (await q('task-title').innerText()) === 'Open invoice');

		await goHome();
		await card('Vanished task topic').click();
		check(`4@${width}: a topic citing an id that does not exist says gone and stays on Home`, Boolean(await wait(async () => /gone/.test(await q('home-note').innerText().catch(() => '')), 10000)) && page.url().endsWith('#/home'));
		if (shots) await page.screenshot({ path: path.join(shots, `gone-${width}.png`) });
	}
} catch (error) {
	console.log('DIAG catchup', JSON.stringify(await (await fetch(STORE + '/api/catchup')).json()).slice(0, 500), 'tasks', (await (await fetch(STORE + '/api/tasks')).json()).tasks?.length, 'url', await app.windows()[0]?.url());
	console.log('DIAG body', (await app.windows()[0]?.locator('body').innerText().catch(() => '')).slice(0, 400));
	check(`no error: ${String(error).slice(0, 400)}`, false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `PASS ${results.length}/${results.length}` : `FAIL ${results.filter(Boolean).length}/${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
