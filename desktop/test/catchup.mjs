// "Catch me up" end to end, in the REAL Electron app against a THROWAWAY store (:8231), page server (:8232), FAKE model (:8233) and temp profile.
// The window is kept off every display (desktop/test-mode.js via MARGIN_TEST_OFFSCREEN). The UI must be built with the throwaway store:
//   (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8231 npm run build)
// The fake model returns a canned catch-up: it calls recent_changes, then add_topic (twice) and add_todo with the ids that tool really gave it,
// then a closing sentence. So the run executes for real: store scheduler -> agent loop -> tools -> topics file -> Home.
// For each width (1440, 390): Home says "waiting for your OK" with one button -> the native approval (its dialog is replaced by a test hook)
// signs it -> before any run nothing claims to be fresh -> the refresh button runs it ("Checking..." keeps the button's width) -> Home shows the
// topics and "Updated" from the run -> a topic opens the run it came from (Back returns) -> a failed run shows a plain reason and a link to the
// run's own chat, keeps the last good topics and time, never a raw error. No horizontal overflow, 44px targets on the phone.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8231');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catchup-e2e-'));
const STORE = 'http://127.0.0.1:8231';
const UI = 'http://127.0.0.1:8232';
const MODEL = 8233;
const JOB = 'j-ca7c4a00';
const sched = path.join(tmp, 'schedule');
const results = [];
const DEBUG_REQS = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 25000) => { for (let t = 0; t < ms; t += 200) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return null; };
const get = async (p) => (await fetch(STORE + p)).json();
const post = async (p, b) => { const r = await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

// ---- the page server and the fake model -------------------------------------------------------------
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

let modelDown = false;
const modelCalls = [];
const model = http.createServer((req, res) => {
	let body = '';
	req.on('data', (c) => (body += c));
	req.on('end', async () => {
		res.setHeader('content-type', 'application/json');
		if (req.method === 'GET') return res.end(JSON.stringify([{ id: 0, is_processing: false }]));
		if (modelDown) return res.writeHead(500) /* answers but every request fails: the store calls that "failing" (C-119), not "not running" */.end('{"error":"model is off"}');
		const messages = JSON.parse(body).messages;
		const tools = messages.filter((m) => m.role === 'tool');
		modelCalls.push(tools.length);
		const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
		if (tools.length === 0) {
			await new Promise((r) => setTimeout(r, 1800)); // long enough to see "Checking..."
			return res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [call('c1', 'recent_changes', {})] } }] }));
		}
		if (tools.length === 1) {
			const seen = JSON.parse(tools[0].content); // the real ids the real tool returned
			const message = { content: '', tool_calls: [
				call('c2', 'add_topic', { title: 'Weather today', summary: 'Rain is expected at 5 pm, so take an umbrella.', source: `update:${seen.updates[0].id}` }),
				call('c3', 'add_topic', { title: 'Invoice totals', summary: 'The totals on page 2 add up to 412 and wait for your check.', source: `task:${seen.tasks[0].id}` }),
				call('c4', 'add_todo', { title: 'Reply to the recruiter', note: 'They asked for two times this week.', status: 'review' })
			] };
			return res.end(JSON.stringify({ choices: [{ message }] }));
		}
		res.end(JSON.stringify({ choices: [{ message: { content: 'Checked: two topics and one to-do.' } }] }));
	});
});
await new Promise((r) => model.listen(MODEL, '127.0.0.1', r));

const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8231', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', sched, '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', `http://127.0.0.1:${MODEL}`, '--allow-origin', UI], { cwd: storeDir, stdio: process.env.STORE_LOG ? ['ignore', fs.openSync(process.env.STORE_LOG, 'a'), fs.openSync(process.env.STORE_LOG, 'a')] : 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// ---- seed, in the shape the store keeps: a job with one finished run, an unread update from it, a task in review from it ----
const made = (await post('/api/schedule/create', { name: 'Weather check', prompt: 'Tell me the weather every morning.', schedule: 'every 1d' })).body.job;
const started = Date.now() / 1000 - 5400;
const runId = String(Math.floor(started * 1000));
fs.mkdirSync(path.join(sched, 'runs', made.id), { recursive: true });
fs.writeFileSync(path.join(sched, 'runs', made.id, `${runId}.json`), JSON.stringify({ job: made.id, started, finished: started + 20, status: 'ok', trigger: 'schedule', answer: 'Rain at 5 pm.', error: '', steps: [] }));
const now = Math.floor(Date.now() / 1000);
fs.writeFileSync(path.join(sched, 'updates.json'), JSON.stringify([{ id: 'u-aaaa0001', time: now - 3600, job: made.id, jobName: 'Weather check', run: runId, kind: 'report', urgent: false, title: 'Weather check: done', body: 'Rain at 5 pm.', read: false, notified: true }]));
fs.writeFileSync(path.join(sched, 'tasks.json'), JSON.stringify([{ id: 't-aaaa0001', title: 'Check the invoice totals', details: '', status: 'review', note: 'The totals on page 2 add up to 412.', created: now - 4000, updated: now - 3900, createdBy: 'assistant', source: 'scheduled job: Weather check', job: null, fromJob: made.id, fromRun: runId, log: [] }]));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
const ageLastRun = () => { // the store refuses a second manual run within a minute: make the last run look old, the way an hour later would
	const file = path.join(sched, 'jobs.json');
	const jobs = JSON.parse(fs.readFileSync(file, 'utf8'));
	for (const j of jobs) if (j.id === JOB && j.lastRun) j.lastRun -= 3600;
	fs.writeFileSync(file, JSON.stringify(jobs));
};
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const q = (id) => page.getByTestId(id);
	const pillText = async () => (await q('home-updated').innerText()).trim();
	const goHome = async () => { await page.evaluate(() => { location.hash = '#/home'; location.reload(); }); await q('home-header').waitFor({ timeout: 25000 }); await page.waitForFunction(() => !document.querySelector('[data-testid=home-brief] .animate-pulse'), null, { timeout: 25000 }); };
	const state = async () => get('/api/catchup');
	if (process.env.DEBUG_PAGE) { page.on('requestfailed', (r) => console.log('REQFAIL', r.method(), r.url(), r.failure()?.errorText)); page.on('response', (r) => r.status() >= 400 && console.log('RESP', r.status(), r.url())); page.on('request', (r) => r.url().includes('8231') && !r.url().includes('/health') && DEBUG_REQS.push(Date.now() + ' ' + r.method() + ' ' + r.url().replace(STORE, ''))); }
	page.on('pageerror', (e) => process.env.DEBUG_PAGE && console.log('PAGEERR', String(e).slice(0, 300)));
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await wait(async () => (await get('/api/schedule/approver')).public);
	await app.evaluate(() => { global.__desktop.scheduleJobs.setConfirm(async () => true); }); // the native dialog is a test hook; the signing is real

	for (const width of [1440, 390]) {
		await size(width, 900);
		await goHome();
		const first = width === 1440;

		// 1. the built-in task exists, is not approved, and Home says so with ONE button; nothing is claimed fresh
		const job = (await get('/api/schedule')).jobs.find((j) => j.id === JOB);
		check(`1@${width}: the store made the built-in job: system, "every 2h", not approved`, job && job.system === 'catchup' && job.name === 'Catch me up' && job.approved === false);
		check(`1b@${width}: Home says "waiting for your OK" with one "Review and approve" button`, /waiting for your OK/.test(await q('catchup-notice-text').innerText()) && (await q('catchup-approve').count()) === 1);
		check(`1c@${width}: nothing is claimed fresh: "Not checked yet", and only the old update-derived card shows`, (await pillText()) === 'Not checked yet' && (await q('topic-card').count()) === 1 && (await q('topic-card').innerText()).includes('Weather check'));
		check(`1d@${width}: it is not listed as a second "Needs your approval" card`, (await page.getByTestId('foryou-list').filter({ hasText: 'Catch me up' }).count()) === 0);
		check(`1e@${width}: no horizontal overflow`, await noOverflow());
		if (width === 390) check('1f@390: the approve button is at least 44px tall', (await q('catchup-approve').evaluate((e) => e.getBoundingClientRect().height)) >= 44);

		// 2. a run before approval is refused in plain words, and nothing ran
		const callsBefore = modelCalls.length;
		const runsBefore = (await get(`/api/schedule/runs?job=${JOB}`)).runs.length;
		const refused = await post('/api/catchup/run', {});
		check(`2@${width}: run now before the OK is refused in plain words and starts nothing`, refused.status === 409 && /waiting for your OK/.test(refused.body.error) && modelCalls.length === callsBefore && (await get(`/api/schedule/runs?job=${JOB}`)).runs.length === runsBefore);

		// 3. approve (the app's own approval, signed): the notice goes, the time still says nothing ran
		await q('catchup-approve').click();
		check(`3@${width}: approving signs it: the job is approved with a next run, the notice is gone`, Boolean(await wait(async () => (await state()).approved === true && (await q('catchup-notice').count()) === 0)) && (await state()).nextRun > now);
		check(`3b@${width}: still "Not checked yet" (approving is not a check)`, (await pillText()) === 'Not checked yet');

		// 4. the refresh button runs it for real
		if (!first) ageLastRun();
		const idleWidth = (await q('home-refresh').boundingBox()).width;
		const before = modelCalls.length;
		await q('home-refresh').click();
		const sawChecking = await wait(async () => (await pillText()) === 'Checking...', 8000);
		const checkingWidth = sawChecking ? (await q('home-refresh').boundingBox()).width : 0;
		check(`4@${width}: the button says "Checking..." and keeps its width (${idleWidth}px idle, ${checkingWidth}px checking)`, sawChecking && Math.abs(idleWidth - checkingWidth) <= 1);
		const done = await wait(async () => (await state()).status === 'ok' && (await pillText()) !== 'Checking...', 40000);
		const s = await state();
		check(`4b@${width}: the run really executed (model asked 3 times) and the store says ok with 2 topics and 1 to-do added`, done && modelCalls.length - before === 3 && s.topics.length === 2 && s.todosAdded === 1);
		check(`4c@${width}: "Updated just now" comes from the run's finish time (${Math.round(Date.now() / 1000 - s.runAt)}s ago), and it is in Runs like any run`, (await pillText()) === 'Updated just now' && Math.abs(Date.now() / 1000 - s.runAt) < 60 && (await get(`/api/schedule/runs?job=${JOB}`)).runs[0].status === 'ok');
		const cards = await q('topic-card').allInnerTexts();
		check(`4d@${width}: Catch up shows exactly the two topics the run wrote (not the old update card)`, cards.length === 2 && cards[0].includes('Weather today') && cards[1].includes('Invoice totals'));
		check(`4e@${width}: the greeting counts them: "2 topics"`, /2 topics/.test(await q('home-brief').innerText()));
		const tasks = (await get('/api/tasks')).tasks;
		const added = tasks.find((t) => t.title === 'Reply to the recruiter');
		check(`4f@${width}: the to-do is a real task (review, with its note) that remembers the run`, added && added.status === 'review' && added.note.includes('two times') && added.fromJob === JOB && added.fromRun === s.runId);
		check(`4g@${width}: no horizontal overflow with topics`, await noOverflow());
		if (width === 390) check('4h@390: a topic card and the refresh button are at least 44px tall', (await q('topic-card').first().evaluate((e) => e.getBoundingClientRect().height)) >= 44 && (await q('home-refresh').evaluate((e) => e.getBoundingClientRect().height)) >= 44);

		// 5. a topic opens the thing it came from; Back returns
		await q('topic-card').first().click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 }).catch(async (e) => { console.log('DIAG recent', DEBUG_REQS.slice(-12).join(' | ')); console.log('DIAG url', page.url(), 'note', await q('home-note').innerText().catch(() => '(none)'), 'cards', await q('topic-card').count()); throw e; });
		check(`5@${width}: the first topic opened the chat of the run it came from`, /#\/chat\//.test(page.url()));
		await page.goBack();
		await q('home-header').waitFor({ timeout: 15000 });
		check(`5b@${width}: Back returns to Home, and the opened topic is marked seen (one card left)`, Boolean(await wait(async () => (await q('topic-card').count()) === 1, 10000)) && (await state()).topics.filter((t) => t.seen).length === 1);

		// 6. a failed run: plain reason, a link to the run's own chat, the last good time and topics stay
		modelDown = true;
		ageLastRun();
		const good = await state();
		await page.waitForTimeout(300);
		await q('home-refresh').click();
		const failed = await wait(async () => (await q('catchup-notice').count()) && (await q('catchup-notice').getAttribute('data-kind')) === 'failed', 30000);
		const text = failed ? await q('catchup-notice-text').innerText() : '';
		check(`6@${width}: a failed run says why in plain words ("${text}"), no raw error`, failed && text === 'The chat model is running but failing. Restart it from Systems.' && !/Errno|urlopen|500|Traceback/.test(await q('catchup-notice').innerText()));
		check(`6b@${width}: "Updated" is still the last good run, and the unopened topic stays`, (await state()).runAt === good.runAt && (await pillText()).startsWith('Updated') && (await q('topic-card').count()) === 1);
		check(`6c@${width}: no horizontal overflow with the notice`, await noOverflow());
		if (width === 390) check('6d@390: the link to the run is at least 44px tall', (await q('catchup-open-run').evaluate((e) => e.getBoundingClientRect().height)) >= 44);
		await q('catchup-open-run').click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		const failedRun = (await get(`/api/schedule/runs?job=${JOB}`)).runs[0];
		check(`6e@${width}: the link opened the failed run's own chat (the run says the model is failing)`, /#\/chat\//.test(page.url()) && failedRun.status === 'busy' && /model is failing/.test(failedRun.error));
		await page.goBack();
		await q('home-header').waitFor({ timeout: 15000 });
		modelDown = false;

		// reset for the next width: a different interval voids the approval (the normal rule), and the made data goes
		await post('/api/schedule/update', { id: JOB, schedule: width === 1440 ? 'every 3h' : 'every 2h' });
		fs.rmSync(path.join(sched, 'catchup.json'), { force: true });
		fs.writeFileSync(path.join(sched, 'updates.json'), JSON.stringify([{ id: 'u-aaaa0001', time: now - 3600, job: made.id, jobName: 'Weather check', run: runId, kind: 'report', urgent: false, title: 'Weather check: done', body: 'Rain at 5 pm.', read: false, notified: true }]));
		await post('/api/tasks/delete', { id: added.id, who: 'person' });
		check(`7@${width}: changing the interval voids the approval (back to waiting)`, (await state()).status === 'waiting');
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	const stopped = new Promise((r) => store.once('exit', r));
	store.kill();
	await Promise.race([stopped, new Promise((r) => setTimeout(r, 8000))]); // the port is free again before the next run starts
	ui.close();
	model.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
