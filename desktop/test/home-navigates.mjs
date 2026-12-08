// Home opens things, it does not expand them: a "Needs your input" task made by a scheduled run opens the CHAT of that run, where a card
// asks the question and a reply in the composer answers it. REAL Electron app, THROWAWAY store (:8211), page server (:8212), temp profile.
// The UI must be built with the throwaway store:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8211 npm run build)
// Checks: no textarea / "Send answer" / aria-expanded rows in Home; a click on the row lands in the run chat (instructions, answer, card);
// a task with only a job opens that job's latest run; a task with neither opens /tasks/<id> (full text + answer box, on that page);
// replying in the chat answers the task (it leaves "For you to review", the reply is on the task); Mark as done; no horizontal overflow at 1440 and 390.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-nav-'));
const STORE = 'http://127.0.0.1:8211';
const UIPORT = 8212;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

// the page server: health and the build; everything else (llama-server's routes) is an empty answer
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8211', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8213', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// a job, one kept run, and three tasks (the store keeps tasks in tasks.json next to updates.json; the test writes the same shape,
// including the job and run a hand_over records)
const job = (await post('/api/schedule/create', { name: 'Email check', prompt: 'Check my mail with the Gmail tools and tell me what needs a reply.', schedule: '52 8,18 * * *', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
const started = now - 600;
fs.writeFileSync(path.join(runsDir, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 9, status: 'ok', trigger: 'manual', answer: 'Gmail tools are unavailable in this run.', error: '', steps: [] }));
const RUN = String(started * 1000);
const QUESTION = 'Gmail tools are unavailable, so I could not read your inbox. Should I try again at noon, or wait until you reconnect the account? '.repeat(3).trim();
const task = (id, title, extra) => ({ id, title, details: '', status: 'input', note: QUESTION, created: now - 500, updated: now - 400, createdBy: 'assistant', source: 'scheduled job: Email check', job: null, log: [], ...extra });
fs.writeFileSync(path.join(tmp, 'schedule', 'tasks.json'), JSON.stringify([
	task('t-00000001', 'Email check blocked: Gmail tools unavailable', { fromJob: job.id, fromRun: RUN }),
	task('t-00000002', 'Only knows its job', { fromJob: job.id, fromRun: null, created: now - 490 }),
	task('t-00000003', 'Old task with no run', { created: now - 480, note: 'Which address should I use for the invoice?' }),
	task('t-00000004', 'A review with no run', { status: 'review', created: now - 475, note: 'Check the totals on page 2.' }),
	task('t-00000005', 'Run that is gone', { fromJob: job.id, fromRun: '123', created: now - 470 })
]));
const tasks = async () => (await (await fetch(STORE + '/api/tasks')).json()).tasks;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => {
		await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height);
		await page.waitForTimeout(500);
	};
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const goHome = async () => { await page.evaluate(() => { location.hash = '#/home'; location.reload(); }); await page.getByTestId('foryou-card').first().waitFor({ timeout: 20000 }); const more = page.getByTestId('foryou-more'); if (await more.count()) await more.click(); };
	// the "For you" cards, by what they say; the one primary button of a card navigates
	const cards = (chip) => page.getByTestId('foryou-card').filter({ hasText: chip });
	const inputCards = () => cards('Needs your input');
	const press = (locator) => locator.getByTestId('foryou-action').click();
	page.on('console', (m) => process.env.DEBUG_PAGE && console.log('CONSOLE', m.type(), m.text().slice(0, 200)));
	page.on('pageerror', (e) => process.env.DEBUG_PAGE && console.log('PAGEERR', String(e).slice(0, 300)));
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const width of [1440, 390]) {
		await size(width, 900);
		await goHome();
		if (process.env.DEBUG_PAGE) console.log('DBG', await inputCards().count(), await page.locator('textarea').count(), await page.getByRole('button', { name: /send answer|answer\.\.\./i }).count(), await page.locator('[aria-expanded="true"]').evaluateAll((e) => e.map((x) => x.outerHTML.slice(0, 120))));
		check(`1@${width}: four input cards, and Home has no textarea, no "Send answer", no "Answer..." button, no expanded row`, (await inputCards().count()) === 4 && (await page.locator('textarea').count()) === 0 && (await page.getByRole('button', { name: /send answer|answer\.\.\./i }).count()) === 0 && (await page.locator('[data-testid=row-open][aria-expanded]').count()) === 0);
		check(`1b@${width}: each card has exactly one primary button (a real button), and at 390 it is at least 44px tall`, await page.getByTestId('foryou-card').evaluateAll((els, w) => els.every((e) => { const b = e.querySelectorAll('[data-testid=foryou-action]'); return b.length === 1 && b[0].tagName === 'BUTTON' && (w > 768 || b[0].getBoundingClientRect().height >= 44); }), width));
		check(`1c@${width}: no horizontal overflow`, await noOverflow());
		// the WHOLE card opens it: at 1440 click the empty padding of the card (not a button); at 390 press the Answer button
		if (width === 1440) await inputCards().first().click({ position: { x: 6, y: 6 } }); else await press(inputCards().first());
		await page.waitForTimeout(300);
		check(`1d@${width}: clicking a row does not expand anything on Home or show a text box there`, !page.url().includes('#/home') || (await page.locator('textarea').count()) === 0);
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		check(`1e@${width}: the row landed in the run chat: instructions, the run's answer and "Ran on schedule" show`, await wait(async () => { const t = await page.locator('body').innerText(); return t.includes('Check my mail with the Gmail tools') && t.includes('Gmail tools are unavailable in this run.') && t.includes('Ran on schedule'); }));
		const card = page.getByTestId('task-card');
		await card.waitFor({ timeout: 15000 });
		check(`1f@${width}: the card says it needs input, shows the question clamped to 2 lines, and has Show all / Mark as done / Dismiss`, (await page.getByTestId('task-card-title').innerText()) === 'This task needs your input' && (await page.getByTestId('task-card-question').evaluate((e) => e.clientHeight < e.scrollHeight)) && (await card.getByRole('button', { name: 'Show all' }).count()) === 1 && (await page.getByTestId('task-card-done').count()) === 1 && (await page.getByTestId('task-card-dismiss').count()) === 1);
		check(`1g@${width}: no horizontal overflow in the chat with the card`, await noOverflow());
		if (width === 390) check('1h@390: the card buttons are at least 44px tall', await card.evaluate((e) => [...e.querySelectorAll('button')].every((b) => b.getBoundingClientRect().height >= 44)));
		await card.getByRole('button', { name: 'Show all' }).click();
		check(`1i@${width}: Show all reveals the whole question`, await page.getByTestId('task-card-question').evaluate((e) => e.clientHeight >= e.scrollHeight));
	}

	// the answer: a reply in the chat's composer
	await size(1440, 900);
	await goHome();
	await press(inputCards().first());
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	await page.getByTestId('task-card').waitFor({ timeout: 15000 });
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Try again at noon please.');
	await box.press('Enter');
	const answered = await wait(async () => { const t = (await tasks()).find((x) => x.id === 't-00000001'); return t && t.status === 'todo' && t.log.some((l) => l.who === 'person' && l.text === 'Try again at noon please.'); });
	check('2: replying in the chat answered the task: the store has the reply on it and the task is back on the assistant list', Boolean(answered));
	check('2b: the card went away', await wait(async () => (await page.getByTestId('task-card').count()) === 0));
	await goHome().catch(() => {});
	await page.waitForTimeout(500);
	check('2c: the answered task is gone from "For you to review" (three left)', (await inputCards().count()) === 3);

	// only the job: the job's latest run
	await press(inputCards().first());
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	check('3: a task that only knows its job opened the job\'s latest run chat', await wait(async () => (await page.locator('body').innerText()).includes('Gmail tools are unavailable in this run.')));

	// an input task with no run opens as its OWN chat: the question, free questions, and the answer by replying
	await goHome();
	await press(inputCards().nth(1));
	await page.waitForURL(/#\/chat\/task-t-00000003/, { timeout: 20000 });
	await page.getByTestId('task-card').waitFor({ timeout: 15000 });
	check('4: an input task with no run opened its own chat: the question is the first message and the card is there', await wait(async () => (await page.locator('body').innerText()).includes('Which address should I use for the invoice?')));
	check('4a: that chat is not in the sidebar Recents', !(await page.locator('aside').innerText()).includes('Old task with no run'));
	for (const width of [1440, 390]) { await size(width, 900); check(`4b@${width}: the task chat has no horizontal overflow`, await noOverflow()); }
	await size(1440, 900);
	const box3 = page.getByRole('textbox');
	await box3.click();
	await box3.fill('billing@example.com');
	await box3.press('Enter');
	check('4c: replying in the task chat answers the task in the store', Boolean(await wait(async () => { const t = (await tasks()).find((x) => x.id === 't-00000003'); return t && t.status === 'todo' && t.log.some((l) => l.text === 'billing@example.com'); })));

	// a review with no run: its own chat too (the note is the first message, the normal composer is there, no lone input)
	await goHome();
	await press(cards('Ready to review').first());
	await page.waitForURL(/#\/chat\/task-t-00000004/, { timeout: 20000 });
	await page.getByTestId('task-card').waitFor({ timeout: 15000 });
	check('4d: a review task with no run opened its own chat with the note as the first message', await wait(async () => (await page.locator('body').innerText()).includes('Check the totals on page 2.')));
	check('4d2: that chat has the normal composer and no lone answer box', (await page.getByRole('textbox').count()) >= 1 && (await page.getByTestId('task-answer').count()) === 0);
	for (const width of [1440, 390]) { await size(width, 900); check(`4e@${width}: the task chat has no horizontal overflow`, await noOverflow()); }

	// the run chat cannot be opened: a visible reason and a link to the job, not a silent bounce
	await size(1440, 900);
	await goHome();
	await press(inputCards().nth(1));
	await page.waitForURL(/#\/tasks\/t-00000005/, { timeout: 20000 });
	check('4f: when the run cannot be opened the task page shows why, with a link to the job page', (await page.getByTestId('task-open-error').innerText()).includes('Could not open the chat') && (await page.getByTestId('task-job-link').getAttribute('href')).includes(`/scheduled/${job.id}`));

	// Mark as done from the card
	await size(1440, 900);
	await goHome();
	await press(inputCards().first());
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	await page.getByTestId('task-card').waitFor({ timeout: 15000 });
	await page.getByTestId('task-card-done').click();
	check('5: Mark as done on the card closes the task in the store and the card goes', Boolean(await wait(async () => (await tasks()).find((x) => x.id === 't-00000002')?.status === 'done')) && Boolean(await wait(async () => (await page.getByTestId('task-card').count()) === 0)));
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
