// Makes the README screenshots (docs/images/*.png) from INVENTED demo content only, in the real Electron app.
//   node desktop/scripts/screenshots.mjs [outDir]          (Node 24; needs `npm ci` in desktop/, ui/apps/chat/ and `uv sync` in store/)
//   then: uv run --with pillow desktop/scripts/optimise-images.py   (shrinks the PNGs; each must stay under 400 KB)
// Every page is made twice, dark (docs/images/<name>.png) and light (docs/images/<name>-light.png); the README shows the one
// that matches the reader's theme with <picture>. The script FAILS (non-zero exit, no half set of images) when an expected
// element is missing or an error text is on the page, so an image can never silently show an error page.
// Nothing of the person's machine is used: a temp HOME for the store, a temp Electron profile with --use-mock-keychain,
// an in-memory Keychain holding an invented Google client and the account demo@example.com (screenshots-store.py),
// the store on :8151, the page server on :8152 and a FAKE model on :8153 (it only answers the catch-up run, with canned
// topics). The window is kept off every display (desktop/test-mode.js). The live store (:8124), llama-server (:8123) and
// the real ~/.margin are never read. No real model runs: the chats are written finished, with canned answers.
// The UI is built here with the throwaway store baked in (VITE_STORE_URL), the way test/scheduled-page.mjs does it.
import { _electron as electron } from 'playwright-core';
import { showBrowser } from '../test/helpers/panel.mjs';
import { demoBoard, boardShot, filesShot, ownMacShot, signedInCardShot, toolbarShot, writeDemoFiles } from './screenshots-features.mjs';
import { mockServer } from '../test/support/rig.mjs';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const root = path.resolve(dir, '..');
const dist = path.join(root, 'ui/apps/chat/dist');
const out = path.resolve(process.argv[2] || path.join(root, 'docs/images'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-shots-'));
const home = path.join(tmp, 'home');
const STORE = 'http://127.0.0.1:8151';
const UIPORT = 8152;
const UI = `http://127.0.0.1:${UIPORT}`;
const MODEL = 8153;
fs.mkdirSync(out, { recursive: true });
// a store left over from an earlier run would answer in place of the new one and show old data: refuse to start
if (await fetch(STORE + '/health').then((r) => r.ok).catch(() => false)) throw new Error(`something already answers on ${STORE}: stop that process first`);

if (!process.env.SKIP_BUILD) {
	const built = spawnSync('npm', ['run', 'build'], { cwd: path.join(root, 'ui/apps/chat'), env: { ...process.env, VITE_STORE_URL: STORE }, stdio: 'ignore' });
	if (built.status !== 0) throw new Error('the UI build failed');
}

const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

// the page server: health, a pretend model list (so the app shows no "no model" error) and the build
const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	const json = (o) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
	if (pathname === '/health') return json({ status: 'ok' });
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	json(pathname === '/slots' ? [] : {});
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));

// demo files for Home's shelf (the store lists the sandbox's work folder)
const work = path.join(home, '.margin/sandbox/work');
fs.mkdirSync(work, { recursive: true });
const demoFiles = {
	'lisbon-itinerary.md': '# Lisbon, 4 days\n\n- Day 1: Alfama walk, tram 28, sunset at Miradouro\n- Day 2: Belem tower and pasteis\n- Day 3: Sintra day trip\n- Day 4: LX Factory, flight home\n',
	'trip-budget.csv': 'item,cost\nFlights,420\nHotel (3 nights),360\nFood,180\nTransport,60\n',
	'parse_dates.py': 'from datetime import datetime\n\n\ndef parse(text: str) -> datetime:\n    return datetime.strptime(text, "%Y-%m-%d")\n\n\nprint(parse("2026-12-01"))\n',
	'packing-list.md': '# Packing list\n\n- [x] Passport\n- [x] Charger\n- [ ] Light jacket\n- [ ] Walking shoes\n',
	'sales-q3.json': '{"region": "north", "units": 1280, "growth": 0.12}\n',
};
for (const [name, text] of Object.entries(demoFiles)) fs.writeFileSync(path.join(work, name), text);

// the fake model: the catch-up run calls recent_changes, then add_topic (three times) and add_todo with the ids that tool really gave it
const model = http.createServer((req, res) => {
	let body = '';
	req.on('data', (c) => (body += c));
	req.on('end', () => {
		res.setHeader('content-type', 'application/json');
		if (req.method === 'GET') return res.end(JSON.stringify([{ id: 0, is_processing: false }]));
		const tools = JSON.parse(body).messages.filter((m) => m.role === 'tool');
		const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
		if (tools.length === 0) return res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [call('c1', 'recent_changes', {})] } }] }));
		if (tools.length === 1) {
			const seen = JSON.parse(tools[0].content);
			const calls = [
				call('c2', 'add_topic', { title: 'Two mails need a reply', summary: 'The dentist wants a yes for Thursday at 10:00, and the gym has a renewal question.', source: `update:${seen.updates.find((u) => u.title.includes('2 mails')).id}` }),
				call('c3', 'add_topic', { title: 'Budget check is waiting for you', summary: 'The Lisbon trip comes to 1,020 so far. The assistant wants your OK on the hotel line.', source: `task:${seen.tasks[0].id}` }),
				call('c4', 'add_topic', { title: 'Rain this evening', summary: 'Showers are expected after 6 pm, so the evening walk may need to move.', source: `update:${seen.updates.find((u) => u.title.includes('showers')).id}` }),
				call('c5', 'add_todo', { title: 'Confirm the dentist for Thursday', note: 'They need an answer by tonight.', status: 'review' })
			];
			return res.end(JSON.stringify({ choices: [{ message: { content: '', tool_calls: calls } }] }));
		}
		res.end(JSON.stringify({ choices: [{ message: { content: 'Checked: three topics and one to-do.' } }] }));
	});
});
await new Promise((r) => model.listen(MODEL, '127.0.0.1', r));

const python = path.join(root, 'store/.venv/bin/python');
const store = spawn(python, [path.join(dir, 'scripts/screenshots-store.py'), home, '--port', '8151', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'),
	'--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'),
	'--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--memory-dir', path.join(tmp, 'memory'), '--summarizer-file', path.join(tmp, 'summarizer.json'),
	'--workspace-file', path.join(tmp, 'workspace.json'), '--traces-url', '', '--agent-url', `http://127.0.0.1:${MODEL}`, '--allow-origin', UI], { cwd: path.join(root, 'store'), stdio: 'ignore' });
let app;
const cleanup = async () => { await app?.close().catch(() => {}); store.kill(); ui.close(); model.close(); await new Promise((r) => setTimeout(r, 800)); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the temp folder is cleaned by the OS later */ } };
try {
	if (!(await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false)))) throw new Error('the throwaway store did not start');

	// ---- demo chats: root -> user -> assistant -> (tool) -> assistant, written the way the UI writes them
	const T0 = Date.now() - 3 * 3600_000;
	let seq = 0;
	const chat = async (name, ageMin, turns) => {
		const convId = `demo-${++seq}`;
		const docs = [];
		let parent = `${convId}-root`;
		const add = (role, content, extra = {}) => {
			const id = `${convId}-m${docs.length}`;
			docs.push({ id, convId, type: parent === null || docs.length === 0 ? 'root' : 'text', timestamp: T0 + docs.length * 20_000, role, content, parent: docs.length ? parent : null, children: [], toolCalls: '', ...extra });
			if (docs.length > 1) docs[docs.findIndex((d) => d.id === parent)].children.push(id);
			parent = id;
			return id;
		};
		docs.push({ id: parent, convId, type: 'root', timestamp: T0, role: 'system', content: '', parent: null, children: [], toolCalls: '' });
		for (const t of turns) {
			if (t.user) add('user', t.user);
			if (t.call) {
				const callId = `${convId}-call${docs.length}`;
				add('assistant', t.say || '', { toolCalls: JSON.stringify([{ id: callId, type: 'function', function: { name: t.call.name, arguments: JSON.stringify(t.call.args) } }]), model: 'demo-model' });
				add('tool', t.call.result, { toolCallId: callId });
			}
			if (t.answer) add('assistant', t.answer, { model: 'demo-model' });
		}
		await post('/api/messages/add', { docs });
		await post('/api/conversations/add', { docs: [{ id: convId, name, lastModified: Date.now() - ageMin * 60_000, currNode: parent }] });
		return convId;
	};
	const errorChat = await chat('Explain this error', 5, [{
		user: 'Explain this error and fix it:\n\nValueError: time data \'2026-13-01\' does not match format \'%Y-%m-%d\'',
		say: 'Let me reproduce it first.',
		call: { name: 'sandbox_run', args: { command: 'python3 parse_dates.py 2026-13-01' }, result: 'Traceback (most recent call last):\n  File "parse_dates.py", line 5, in parse\n    return datetime.strptime(text, "%Y-%m-%d")\nValueError: time data \'2026-13-01\' does not match format \'%Y-%m-%d\'' },
		answer: '## What the error means\n\n`strptime` read `2026-13-01` as year 2026, **month 13**, day 1. There is no 13th month, so it refuses the value. The format string is fine; the *date* is wrong.\n\n## The fix\n\nCheck the input and say which value was bad:\n\n```python\nfrom datetime import datetime\n\n\ndef parse(text: str) -> datetime:\n    try:\n        return datetime.strptime(text, "%Y-%m-%d")\n    except ValueError as error:\n        raise ValueError(f"not a real date: {text!r}") from error\n```',
	}]);
	const tripChat = await chat('Trip planning', 40, [{ user: 'Plan 4 days in Lisbon on a modest budget.', answer: 'Here is a relaxed plan: Alfama and tram 28 on day one, Belem on day two, Sintra on day three and LX Factory on the last day.' }]);
	await chat('Summarize meeting notes', 95, [{ user: 'Summarize these notes in three bullets.', answer: '- Launch moved to the 14th\n- Design review on Friday\n- Two open questions on pricing' }]);
	await chat('Recipe ideas for the week', 180, [{ user: 'Give me five quick dinners with rice.', answer: 'Fried rice, burrito bowls, a rice and bean skillet, congee and stuffed peppers.' }]);
	await chat('Regex for phone numbers', 1500, [{ user: 'A regex for US phone numbers?', answer: 'Try `^\\(?\\d{3}\\)?[ -]?\\d{3}[ -]?\\d{4}$`.' }]);
	await chat('Birthday message draft', 2900, [{ user: 'Write a warm birthday message for a colleague.', answer: 'Happy birthday! Thank you for being such a generous teammate. Enjoy your day.' }]);


	// ---- demo tasks, three scheduled jobs with kept runs, and a few updates
	await post('/api/tasks/create', { title: 'Book Lisbon flights', details: 'Compare two fares before Friday.', who: 'person' });
	await post('/api/tasks/create', { title: 'Renew the library card', details: 'Bring a proof of address.', who: 'person' });
	await post('/api/tasks/create', { title: 'Draft the Q3 sales summary', details: 'Use sales-q3.json.', who: 'assistant' });
	const now = Math.floor(Date.now() / 1000);
	const makeJob = async (spec, runs) => {
		const made = (await post('/api/schedule/create', spec)).job;
		if (!made?.id) throw new Error(`the demo job "${spec.name}" was not created`);
		const dir2 = path.join(tmp, 'schedule', 'runs', made.id);
		fs.mkdirSync(dir2, { recursive: true });
		const ids = runs.map(([age, answer]) => {
			const started = now - age;
			fs.writeFileSync(path.join(dir2, `${started * 1000}.json`), JSON.stringify({ job: made.id, started, finished: started + 12, status: 'ok', trigger: 'schedule', answer, error: '', steps: [{ tool: 'gmail_search', ok: true }] }));
			return String(started * 1000);
		});
		return { job: made, ids };
	};
	const inbox = await makeJob({ name: 'Morning inbox summary', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8 * * *', report: 'always', googleAccounts: ['demo@example.com'] }, [
		[86400 + 3600, 'Nothing needs a reply today. Two newsletters and a shipping notice.'],
		[3600, 'Two mails need a reply today:\n\n- **Dentist:** confirm Thursday at 10:00\n- **Maple Street Gym:** the membership renewal question']
	]);
	const budget = await makeJob({ name: 'Friday budget check', prompt: 'Add up this week in trip-budget.csv and say if it is over 1,000.', schedule: '0 17 * * 5', report: 'always' }, [[5 * 86400, 'The trip budget comes to 1,020. That is 20 over the limit.']]);
	const weather = await makeJob({ name: 'Weather before the walk', prompt: 'Tell me if it will rain this evening.', schedule: 'every 1d', report: 'always' }, [[7200, 'Showers are expected after 6 pm.']]);
	const update = (n, age, job, runId, title, body, read, urgent = false) => ({ id: `u-d3a0000${n}`, time: now - age, job: job.id, jobName: job.name, run: runId, kind: 'report', urgent, title, body, read, notified: true });
	fs.writeFileSync(path.join(tmp, 'schedule', 'updates.json'), JSON.stringify([
		update(1, 3500, inbox.job, inbox.ids[1], 'Morning inbox summary: 2 mails need a reply', 'Dentist: confirm Thursday at 10:00. Maple Street Gym: the membership renewal question.', false),
		update(2, 7000, weather.job, weather.ids[0], 'Weather before the walk: showers after 6 pm', 'Showers are expected after 6 pm. Take an umbrella.', false),
		update(3, 5 * 86400 - 600, budget.job, budget.ids[0], 'Friday budget check: 20 over', 'The trip budget comes to 1,020. That is 20 over the limit.', true),
		update(4, 90000, inbox.job, inbox.ids[0], 'Morning inbox summary: nothing to reply to', 'Two newsletters and a shipping notice.', true),
		update(5, 1800, budget.job, budget.ids[0], 'Hotel booking: confirm the Lisbon room by Friday', 'The hotel holds the room until Friday noon. Reply to keep it.', false, true),
		update(6, 2400, budget.job, budget.ids[0], 'Flight check-in opens tonight: Lisbon on Friday', 'Check in before 9 pm to pick your seats.', false, true)
	]));
	const job = inbox.job;

	// the whiteboard of the trip chat, and files in its folder (Files tab): written through the store, as the app does
	const token = (await (await fetch(`${STORE}/api/ui-token`, { headers: { origin: UI, 'sec-fetch-site': 'same-site' } })).json()).token;
	const board = await fetch(`${STORE}/api/chats/${tripChat}/board`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: demoBoard() });
	if (!board.ok) throw new Error('the demo whiteboard was not saved');
	const chatDir = (await (await fetch(`${STORE}/api/memory?conv=${tripChat}`)).json()).chatDir;
	if (!chatDir) throw new Error('the trip chat has no folder');
	writeDemoFiles(chatDir);

	const profile = path.join(tmp, 'profile');
	app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, HOME: home, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_TEST_OFFSCREEN: '1', DOCKER_HOST: 'unix:///nonexistent/margin-shots.sock' /* the person's own Docker is never asked */ } });
	const page = await app.firstWindow();
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await app.evaluate(() => { global.__desktop.scheduleJobs.setConfirm(async () => true); }); // the native approval dialog is a test hook; the signing is real
	const size = async (w, h) => { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(500); };
	await size(1440, 900);

	// ---- helpers. Anything missing throws with the name of the picture, so no run can quietly save an error page.
	const BAD = /something went wrong|failed to|error:|unable to connect|not reachable|couldn.t reach|could not reach|can.t reach|try again|404|not found/i;
	const q = (id) => page.getByTestId(id);
	const need = async (name, id, ms = 20000) => { await q(id).first().waitFor({ timeout: ms }).catch(async () => { throw new Error(`${name}: the element [data-testid=${id}] never showed${process.env.DEBUG_SHOTS ? ': ' + (await page.locator('body').innerText().catch(() => '')).replace(/\n+/g, " | ").slice(0, 1500) : ''}`); }); };
	const settle = async (name, theme) => {
		await page.waitForFunction(() => !document.querySelector('[data-testid=skeleton], .animate-pulse'), null, { timeout: 20000 }).catch(() => { throw new Error(`${name}: a skeleton is still showing`); });
		await page.evaluate(() => { for (const e of document.querySelectorAll('*')) if (e.scrollTop > 0) e.scrollTop = 0; });
		const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
		if (isDark !== (theme === 'dark')) throw new Error(`${name}: the ${theme} theme did not apply`);
		// the one-time Home note about "This is my own Mac" would sit over every Home picture: the person closes it once, and so does this
		for (const x of await page.getByTestId('own-mac-note-close').all()) await x.click().catch(() => {});
		// a toast ("2 new updates ...") would sit over the picture: close it
		for (const x of await page.locator('[data-sonner-toast] [data-close-button], [data-sonner-toast] button[aria-label*=lose]').all()) await x.click().catch(() => {});
		await page.waitForTimeout(700);
	};
	const go = async (hash, theme) => {
		await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
		await page.emulateMedia({ colorScheme: theme }); // the app's mode is "system": it follows the page's colour scheme
		await page.evaluate((h) => { location.hash = h; location.reload(); }, hash);
		await page.waitForTimeout(2500);
		for (const x of await page.locator('[data-sonner-toast] [data-close-button], [data-sonner-toast] button[aria-label*=lose]').all()) await x.click().catch(() => {}); // a toast would sit over what the next step clicks
	};
	const checkNoError = async (name) => {
		const text = (await page.locator('body').innerText()).replace(/ValueError[^\n]*/g, '').replace(/Explain this error/g, '').replace(/does not match format[^\n]*/g, '');
		const hit = text.match(BAD);
		if (hit) throw new Error(`${name}: an error-like text is on the page: "${hit[0]}"`);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
		if (overflow) throw new Error(`${name}: the page overflows sideways`);
	};
	const written = [];
	const FILTER = process.env.SHOTS_ONLY?.split(',');
	const shot = async (name, theme, only) => {
		await settle(name, theme);
		await checkNoError(name);
		if (FILTER && !FILTER.includes(name)) return;
		const file = `${name}${theme === 'light' ? '-light' : ''}.png`;
		if (only === 'catchup') {
			// from the "Catch up" heading down to the bottom of the topic cards
			const head = await page.getByText('Catch up', { exact: true }).first().boundingBox();
			const last = await q('topic-card').last().boundingBox();
			if (!head || !last) throw new Error('catchup: the heading or the cards are missing');
			await page.screenshot({ path: path.join(stage, file), clip: { x: head.x - 48, y: head.y - 24, width: 1000 + 96, height: last.y + last.height - head.y + 48 } });
		}
		else if (only) await q(only).screenshot({ path: path.join(stage, file) });
		else await page.screenshot({ path: path.join(stage, file) });
		written.push(file);
		if (FILTER) fs.copyFileSync(path.join(stage, file), path.join(out, file)); // a partial run (SHOTS_ONLY) keeps each picture as it is made, so it can be looked at while the rest runs
		console.log('saved', file);
	};
	// pictures are made in a staging folder and moved into `out` only when the whole set worked
	const stage = path.join(tmp, 'stage');
	fs.mkdirSync(stage);

	// ---- catch-up: approve it, run it, wait for its topics (once; the topics are kept for both themes)
	await go('#/home', 'dark');
	await need('catch-up', 'catchup-approve');
	await q('catchup-approve').click();
	await wait(async () => (await q('catchup-notice').count()) === 0);
	await q('home-refresh').click();
	if (!(await wait(async () => (await q('topic-card').count()) >= 3, 60000))) throw new Error('catch-up: the run never produced three topic cards');

	// approve the demo jobs so the lists show them as on, not "waiting for your OK"
	for (const j of [inbox.job, budget.job, weather.job]) {
		await go(`#/scheduled/${j.id}`, 'dark');
		await need('approve job', 'detail-approve');
		await q('detail-approve').click();
		if (!(await wait(async () => (await q('detail-approve').count()) === 0))) throw new Error(`the demo job ${j.name} was not approved`);
	}

	for (const theme of ['dark', 'light']) {
		await size(1440, 900);
		await size(1440, 1300); // tall enough to show every Home section
		await go('#/home', theme);
		await need('home', 'home-header');
		await need('home', 'topic-card');
		await need('home', 'home-needs-you'); // the Needs you row: urgent updates that stay until handled
		await shot('home', theme);
		await shot('catchup', theme, 'catchup');
		await size(1440, 900);

		await go(`#/chat/${errorChat}`, theme);
		await page.getByText('What the error means').first().waitFor({ timeout: 15000 }).catch(() => { throw new Error('chat: the rendered answer never showed'); });
		await shot('chat', theme);

		await go('#/scheduled', theme);
		await need('scheduled', 'scheduled-list');
		await shot('scheduled', theme);

		await go(`#/scheduled/${job.id}`, theme);
		await need('scheduled-job', 'history-run');
		await shot('scheduled-job', theme);
		await q('history-run').first().click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		await need('scheduled-run', 'side-panel-toggle');
		await q('side-panel-toggle').click();
		await need('scheduled-run', 'side-tab-runs');
		await q('side-tab-runs').click();
		await page.waitForTimeout(800);
		await shot('scheduled-run', theme);
		await page.getByRole('button', { name: 'Close the side panel' }).click(); // close the panel again for the next page
		await page.waitForTimeout(600);

		await go('#/updates', theme);
		await need('updates', 'update-row');
		await shot('updates', theme);

		await size(1440, 1300); // tall enough for every part on the list
		await go('#/systems', theme);
		await need('systems', 'home-systems');
		await need('systems', 'model-row');
		await page.waitForTimeout(2500); // the statuses and the "Running since" hints arrive a moment after the rows
		await shot('systems', theme);
		await size(1440, 900);

		await go('#/connectors', theme);
		await need('connectors', 'connectors-page');
		await need('connectors', 'connector-row');
		await page.waitForTimeout(1500);
		await shot('connectors', theme);

		// the phone: Home at 390 wide
		await size(390, 844);
		await go('#/home', theme);
		await need('home-phone', 'home-header');
		await need('home-phone', 'topic-card');
		await shot('home-phone', theme);
		await size(1440, 900);

		// the side-panel browser on a harmless public page
		await go('#/home', theme);
		await need('side-panel-browser', 'home-header');
		if (!(await page.getByTestId('side-panel').count())) await q('side-panel-toggle').click();
		const panel = q('side-panel');
		await showBrowser(page);
		await page.waitForTimeout(800);
		await panel.getByTestId('live-address').fill('example.com');
		await page.keyboard.press('Enter');
		if (!(await wait(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => /example\.com/.test(c.getURL()))), 30000))) throw new Error('side-panel-browser: example.com never loaded');
		await page.waitForTimeout(2500);
		// a docked page is a separate view the page screenshot cannot see: lay its picture over the panel's browser area
		const area = await panel.getByTestId('live-area').boundingBox();
		const dataUrl = await app.evaluate(async ({ webContents }) => {
			const c = webContents.getAllWebContents().find((x) => /example\.com/.test(x.getURL()));
			return c ? (await c.capturePage()).toDataURL() : null;
		});
		if (!dataUrl) throw new Error('side-panel-browser: no docked page to capture');
		await page.evaluate(([src, a]) => { const img = document.createElement('img'); img.src = src; Object.assign(img.style, { position: 'fixed', left: a.x + 'px', top: a.y + 'px', width: a.width + 'px', height: a.height + 'px', zIndex: 99999, objectFit: 'fill' }); document.body.append(img); return img.decode(); }, [dataUrl, area]);
		await shot('side-panel-browser', theme);
		await toolbarShot({ page, app, q, need, shot, wait }, theme, panel);
		await page.getByRole('button', { name: 'Close the side panel' }).click(); // close it again so the next theme starts clean
		await page.waitForTimeout(600);
	}

	// the features added after the first set: each has its own page. The model is scripted only for the signed-in card, and only from here on, so no picture above shows it.
	const ctx = { page, app, q, need, shot, go, wait, STORE, UI, boardChat: tripChat, filesChat: tripChat };
	const plan = [];
	await mockServer(page, { toolServer: () => ({ error: 'no server tools here' }), modelReply: (n, body) => (body.messages.at(-1)?.role === 'tool' ? { text: 'Done.' } : plan.length ? { call: plan.shift() } : { text: 'Nothing to do.' }) });
	await page.route(/\/props(\?|$)/, (r) => r.fulfill({ json: { build_info: 'mock', model_path: 'none', role: 'router', ui_agent: true, ui_settings: {} } }));
	for (const theme of ['dark', 'light']) {
		await size(1440, 900);
		await boardShot(ctx, theme);
		await filesShot(ctx, theme);
		await ownMacShot(ctx, theme);
	}
	for (const theme of ['dark', 'light']) await signedInCardShot(ctx, theme, { plan }); // last: its chat would otherwise show in the sidebar of the pictures above

	// the whole set worked: now (and only now) replace the pictures
	for (const file of written) fs.copyFileSync(path.join(stage, file), path.join(out, file));
	console.log(`wrote ${written.length} pictures to ${out}`);
} finally {
	await cleanup();
}
process.exit(0);
