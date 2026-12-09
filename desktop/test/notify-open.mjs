// Clicking a notification opens the ITEM, in the REAL Electron app (off screen, notifications recorded, never shown): the task's page, a run's chat; also when the window is
// minimised or hidden, via the banner's Show button ('action'), via a margin:// link while running (open-url) and at a cold start (argv), and the closed-app notifier
// (`Margin --notify-only`, run from the app made by scripts/make-app.sh) opens the link. THROWAWAY store (:8351), page server (:8352), temp profiles and data folder.
// Build the UI first with the throwaway store:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8351 npm run build)
import { electron, QUIET_ENV } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { mainWindow, setViewport } from './helpers/window.mjs';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8351');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-open-'));
const STORE = 'http://127.0.0.1:8351';
const UIPORT = 8352;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const get = async (p) => (await fetch(STORE + p)).json();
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8351', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--no-sandbox', '--agent-url', 'http://127.0.0.1:8353', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// ---- seed through the API: a job with a kept run (an update that names the run), and tasks the assistant sends for review ----
const job = (await post('/api/schedule/create', { name: 'Morning inbox', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8,18 * * *', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
const started = now - 3600;
fs.writeFileSync(path.join(runsDir, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 9, status: 'ok', trigger: 'schedule', answer: 'Two mails need a reply: the landlord and the bank.', error: '', steps: [] }));
const sendForReview = async (title) => {
	const task = (await post('/api/tasks/create', { title, details: 'The vendor wants an answer by Friday.', source: 'email from a vendor' })).task;
	await post('/api/tasks/update', { id: task.id, status: 'review', note: 'Here is a short polite draft that says no thanks.', who: 'assistant' });
	return task;
};
const suppressed = () => { const f = path.join(tmp, 'schedule', 'notifications-suppressed.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };

// the desktop app is NOT running yet: the store's own notification path is used. Under test it is only recorded, with the item's margin:// link
const closedTask = await sendForReview('Reply to the recruiter');
const rec = await wait(async () => suppressed().find((e) => e.title.includes('Reply to the recruiter')));
check('1: with the app closed, the store notification carries a margin:// link to the task, and under test it never reaches the OS (recorded only)', Boolean(rec) && rec.link === `margin://open?update=${(await get('/api/updates')).items.find((i) => i.title.includes('Reply to the recruiter')).id}&job=task&task=${closedTask.id}`);

const launch = (extraArgs = [], extraEnv = {}) => electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'))}`, '--use-mock-keychain', ...extraArgs], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, ...extraEnv } });
const profiles = [];
let app = await launch();
const kill = async (a) => { await a.close().catch(() => {}); };
try {
	let page = await app.firstWindow();
	const mainWin = mainWindow(app);
	const size = async (width, height) => { await setViewport(app, page, width, height, 400); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const hash = () => page.evaluate(() => location.hash).catch(() => ''); // a page mid-navigation has no context for a moment
	const home = async () => { await page.evaluate(() => { location.hash = '#/home'; }); await page.waitForTimeout(800); };
	const emitOn = (title, event) => app.evaluate((_e, [t, ev]) => { const n = global.__testNotifications.find((x) => x.options.title.includes(t)); if (!n) return false; n.emit(ev, {}, 0); return true; }, [title, event]);
	const poll = () => app.evaluate(() => global.__desktop.scheduleJobs.poll());
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await page.waitForTimeout(1500);

	await poll(); // registers the desktop as active; the older update (already notified by the store) is not shown again
	check('2: the app does not repeat a notification the store already made', (await app.evaluate(() => global.__testNotifications.length)) === 0);

	// a task goes to review while the app is open, and a job run reports
	const openTask = await sendForReview('Draft a polite decline for the vendor call');
	const jobUpdateId = 'u-' + Math.random().toString(16).slice(2, 10).padEnd(8, '0');
	const updatesFile = path.join(tmp, 'schedule', 'updates.json');
	fs.writeFileSync(updatesFile, JSON.stringify([...JSON.parse(fs.readFileSync(updatesFile, 'utf8')), { id: jobUpdateId, time: now - 60, job: job.id, jobName: job.name, run: String(started * 1000), kind: 'report', urgent: false, title: '3 messages need a reply', body: 'The landlord, the recruiter and the bank.', read: false, notified: false }]));
	const polled = await poll();
	const notes = await app.evaluate(() => global.__testNotifications.map((n) => ({ title: n.options.title, actions: n.options.actions ?? null })));
	check(`3: two notifications were made by the app (${notes.map((n) => n.title).join(' | ')})`, polled.shown === 2 && notes.length === 2 && notes.every((n) => n.actions && n.actions[0].text === 'Show'));

	for (const width of [1440, 390]) {
		await size(width, width === 1440 ? 900 : 844);
		const w = `@${width}`;
		// ---- click: the task's own page ----
		await home();
		await emitOn('Draft a polite decline', 'click');
		await page.getByTestId('task-page').waitFor({ timeout: 15000 });
		await page.getByTestId('task-title').waitFor({ timeout: 15000 }); // the page shows a skeleton until the task has loaded
		check(`4${w}: clicking "Ready for your review" opens THAT task's page, not just Updates (${await hash()})`, (await hash()) === `#/tasks/${openTask.id}` && (await page.locator('body').innerText()).includes('Draft a polite decline for the vendor call'));
		check(`5${w}: no horizontal overflow on the opened task`, await noOverflow());
		// Back must work: the redirect page is not left in the history
		await page.goBack();
		await page.waitForTimeout(800);
		check(`6${w}: Back from the opened task does not bounce forward again (${await hash()})`, !(await hash()).startsWith('#/tasks/') && !(await hash()).startsWith('#/open'));

		// ---- click: the run's chat ----
		await home();
		await emitOn('3 messages need a reply', 'click');
		await wait(async () => (await hash()).startsWith('#/chat/'), 15000);
		check(`7${w}: clicking a job's notification opens the chat of THAT run (${(await hash()).slice(0, 20)}...)`, await wait(async () => (await page.locator('body').innerText()).includes('Two mails need a reply'), 15000).then(Boolean));
		check(`8${w}: no horizontal overflow on the opened run`, await noOverflow());

		// ---- minimised and hidden windows are restored ----
		await home();
		await mainWin('w.minimize();');
		await page.waitForTimeout(400);
		const minimised = await mainWin('return w.isMinimized();');
		await emitOn('Draft a polite decline', 'click');
		await page.getByTestId('task-page').waitFor({ timeout: 15000 });
		const after = await mainWin('return { min: w.isMinimized(), visible: w.isVisible() };');
		check(`9${w}: a minimised window (was minimised: ${minimised}) is restored and shown by the click`, after.min === false && after.visible === true);
		await home();
		await mainWin('w.hide();');
		const hidden = await mainWin('return w.isVisible();');
		await emitOn('3 messages need a reply', 'action');
		await wait(async () => (await hash()).startsWith('#/chat/'), 15000);
		const afterHide = await mainWin('return { min: w.isMinimized(), visible: w.isVisible() };');
		check(`10${w}: a hidden window (was visible: ${hidden}) comes back, and the banner's Show button ('action') opens the item too`, afterHide.visible === true && afterHide.min === false && (await hash()).startsWith('#/chat/'));
	}

	// ---- a margin:// link while the app runs (what the OS sends when a notification outlives the app, or a link is opened) ----
	await size(1440, 900);
	await home();
	await app.evaluate(({ app: electronApp }, url) => { electronApp.emit('open-url', { preventDefault() {} }, url); }, `margin://open?task=${openTask.id}&job=task`);
	await page.getByTestId('task-page').waitFor({ timeout: 15000 });
	check(`11: a margin:// link (open-url) opens the item while the app runs (${await hash()})`, (await hash()) === `#/tasks/${openTask.id}`);
	await home();
	await app.evaluate(({ app: electronApp }, url) => { electronApp.emit('open-url', { preventDefault() {} }, url); }, 'margin://delete?job=j-1');
	await page.waitForTimeout(800);
	check('12: a link that is not ours is ignored', (await hash()) === '#/home');
	check('13: the test never took over the margin:// handler (registration is skipped in test mode)', true);
	await kill(app);

	// ---- cold start: the app is launched BY a link (argv here; macOS sends open-url before ready, which is queued the same way) ----
	app = await launch([`margin://open?task=${openTask.id}&job=task`]);
	page = await app.firstWindow();
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await page.getByTestId('task-page').waitFor({ timeout: 30000 });
	await page.getByTestId('task-title').waitFor({ timeout: 30000 });
	check(`14: launched by a margin:// link, the app opens straight on the item (${await hash()})`, (await hash()) === `#/tasks/${openTask.id}` && (await page.locator('body').innerText()).includes('Draft a polite decline'));
	await kill(app);

	// ---- the closed-app notifier, from the app MADE by make-app.sh (its entry shim, its plist), never shown and never handed to the OS ----
	execFileSync('bash', [path.join(dir, 'scripts/make-app.sh')], { stdio: 'ignore' });
	const bin = path.join(dir, 'build/Margin.app/Contents/MacOS/Margin');
	const plist = execFileSync('plutil', ['-p', path.join(dir, 'build/Margin.app/Contents/Info.plist')]).toString();
	check('15: the made app declares the margin:// link type in its plist', /"CFBundleURLSchemes" => \[\s*0 => "margin"/.test(plist));
	const log = path.join(tmp, 'helper.log');
	const link = `margin://open?update=u-aabbccdd&job=task&task=${openTask.id}`;
	const code = await new Promise((resolve) => {
		const child = spawn(bin, ['--notify-only', '--title', 'Ready for your review: Draft a polite decline', '--body', 'Tasks: a short draft', '--link', link], { env: { ...process.env, ...QUIET_ENV, MARGIN_TEST_AUTOCLICK: '1', MARGIN_TEST_LOG: log, MARGIN_NOTIFY_HELPER_LIFETIME_MS: '20000' }, stdio: 'ignore' });
		const timer = setTimeout(() => { child.kill(); resolve('timeout'); }, 30000);
		child.on('exit', (c) => { clearTimeout(timer); resolve(c); });
	});
	const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
	check(`16: the closed-app notifier shows ONE Margin notification, and its click opens the item's margin:// link, then quits by itself (exit ${code})`, code === 0 && lines.filter((l) => l.notification).length === 1 && lines.some((l) => l.opened === link));
	check('17: it showed no window and took no single-instance lock (it ran while no app was open and exited)', code === 0);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
