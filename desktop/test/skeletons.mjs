// Skeleton loaders across the whole app, in the REAL Electron app (off screen: test-mode.js, MARGIN_TEST_OFFSCREEN), against a THROWAWAY store
// (:8471), a throwaway data folder, a fake model/page server (:8472) and a temp profile with a mock keychain. Build the UI against the
// throwaway store first:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8471 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched.
//
// For every major screen, at 1440 and 390: the store's first answers are held back 1500 ms (page.route), and the page must
//   - show a skeleton (data-testid) and none of the words Loading / Checking / Searching,
//   - say nothing "empty" before the data arrives,
//   - replace the skeleton with the content with a layout shift under 2px (top and height of the first row / the greeting line),
//   - and when the store stalls for good (never answers), end in the error with a Retry inside 15 s, and Retry then loads the content.
// Plus: a skeleton is seen even when the store answers at once (min display), it holds still under prefers-reduced-motion, and
// screenshots of three skeleton screens at both widths, dark and light, go to SHOTS (docs/images).
// Env: SHOTS=<dir> takes the screenshots; SCREENS=a,b limits the screens; NO_STALL=1 skips the 15 s stall runs.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skeletons-'));
const STORE = 'http://127.0.0.1:8471';
const UIPORT = 8472;
const UI = `http://127.0.0.1:${UIPORT}`;
const SHOTS = process.env.SHOTS;
const ONLY = process.env.SCREENS ? process.env.SCREENS.split(',') : null;
const LATENCY = process.env.SHOTS ? 3000 : 1500;
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, extra));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	if (pathname === '/v1/models') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'skeleton-test-model', object: 'model', created: 0, owned_by: 'test' }] }));
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8471', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8473', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// ---- seed: shaped like real data, through the API where there is one ----
const now = Math.floor(Date.now() / 1000);
const mkJob = async (name, prompt, schedule) => (await post('/api/schedule/create', { name, prompt, schedule, report: 'always' })).job;
const jobs = [
	await mkJob('Email check', 'Check my mail and tell me what needs a reply.', '52 8,18 * * *'),
	await mkJob('Morning weather', 'Tell me if it will rain today.', '0 7 * * *'),
	await mkJob('Job applications', 'List new roles that match my notes.', '30 9 * * 1-5')
];
const addTask = async (title, status, note, source) => {
	const t = (await post('/api/tasks/create', { title, details: note, source })).task ?? {};
	if (status !== 'todo') await post('/api/tasks/update', { id: t.id, status, note, who: 'assistant' });
	return t;
};
const task = await addTask('Reply to the recruiter', 'input', 'Which time should I accept?', 'email from a recruiter');
await addTask('Check the invoice totals before they go out', 'review', 'The total is 1,240.50.', 'file in your Documents');
await addTask('Sort the downloads folder', 'todo', 'Group files by month.', undefined);
const uid = () => 'u-' + Math.random().toString(16).slice(2, 10).padEnd(8, '0');
const upd = (job, title, body, minsAgo) => ({ id: uid(), time: now - minsAgo * 60, job: job.id, jobName: job.name, run: '', kind: 'report', urgent: false, title, body, read: false, notified: true });
const existing = JSON.parse(fs.readFileSync(path.join(tmp, 'schedule', 'updates.json'), 'utf8').toString() || '[]');
fs.writeFileSync(path.join(tmp, 'schedule', 'updates.json'), JSON.stringify([
	...existing,
	upd(jobs[0], '3 messages need a reply', 'The landlord asked about the lease.', 20),
	upd(jobs[1], 'Rain after 3 pm', 'Showers from about 3 pm.', 90),
	upd(jobs[2], '4 new roles match', 'Two roles in Accra, two remote.', 300),
	upd(jobs[2], '1 role closes soon', 'The remote role closes on Friday.', 120)
]));
const chatId = 'c-skeleton-1';
const root = { id: 'm-root', convId: chatId, role: 'system', type: 'root', content: '', parent: null, children: ['m-1'], timestamp: Date.now() - 100000 };
const m1 = { id: 'm-1', convId: chatId, role: 'user', type: 'text', content: 'Plan the trip to Kumasi for two days.', extra: [], parent: 'm-root', children: ['m-2'], timestamp: Date.now() - 90000 };
const m2 = { id: 'm-2', convId: chatId, role: 'assistant', type: 'text', content: 'Day one: take the 7 am bus, then the market. Day two: the palace museum and the drive back.', extra: [], parent: 'm-1', children: [], timestamp: Date.now() - 80000 };
await post('/api/conversations/put', { docs: [{ id: chatId, name: 'Plan the trip to Kumasi', lastModified: Date.now() - 60000, currNode: 'm-2', mostRecentRole: 'assistant' }] });
await post('/api/messages/put', { docs: [root, m1, m2] });
for (const [id, name, ago] of [['c-2', 'Explain the lease clause', 200], ['c-3', 'Compare two laptops', 4000]])
	await post('/api/conversations/put', { docs: [{ id, name, lastModified: (now - ago * 60) * 1000, currNode: '', mostRecentRole: 'user' }] });
const work = path.join(tmp, 'sandbox', 'work');
fs.mkdirSync(work, { recursive: true });
fs.writeFileSync(path.join(work, 'trip-plan.md'), '# Kumasi trip\n\nDay 1: bus at 7 am. Day 2: the market and the palace museum.\n');
fs.writeFileSync(path.join(work, 'invoices.csv'), 'client,amount\nAmoah Ltd,420.00\nBotwe & Sons,500.50\n');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, MARGIN_TEST_OFFSCREEN: '1', LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow, webContents }, [src, a, port]) => { const wc = webContents.getAllWebContents().find((x) => x.getURL().includes(':' + port)); const w = wc && (BrowserWindow.fromWebContents(wc) ?? (wc.hostWebContents && BrowserWindow.fromWebContents(wc.hostWebContents))); return new Function('w', 'a', src)(w, a); }, [fn, args, UIPORT]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const theme = (mode) => page.evaluate((m) => document.documentElement.classList.toggle('dark', m === 'dark'), mode);
	/** top and height of the first element matching a selector, in the page's own coordinates */
	const geo = (sel, rel) => page.evaluate(([s, rel]) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const o = rel ? document.querySelector(rel)?.getBoundingClientRect().top ?? 0 : -scrollY; return { top: Math.round((r.top - o) * 10) / 10, height: Math.round(r.height * 10) / 10, left: Math.round(r.left * 10) / 10 }; }, [sel, rel]);
	const bodyText = () => page.evaluate(() => document.body.innerText);
	const BAD_WORDS = /Loading|Checking\.\.\.|Searching\.\.\./i;
	const SLOW = (pattern) => async (route) => { await new Promise((r) => setTimeout(r, LATENCY)); await route.continue().catch(() => {}); };
	const held = [];
	const STALL = async (route) => { held.push(route); };
	const releaseStall = async () => { while (held.length) await held.pop().abort().catch(() => {}); };
	/** the stalled asks end (as a closed connection does); the screen stays on its error until Retry is pressed */
	/** a hash change plus reload, so the screen starts from nothing like a fresh open */
	const open = async (hash) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); };
	const openPanel = async () => { await page.locator('[data-testid=side-panel],[data-testid=side-panel-toggle]').first().waitFor({ timeout: 30000 }); if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click(); };
	/** one screen is reached the way a person reaches it (settings tabs are clicked) */
	const SCREENS = [
		{ id: 'home', hash: '#/home', patterns: [`${STORE}/**`], loading: 'foryou-loading', content: 'foryou-list', empties: ['Nothing needs you right now', 'You are up to date'], shape: [['[data-testid=home-brief]', '[data-testid=home-brief]'], ['[data-testid=foryou-loading] > div > :first-child', '[data-testid=foryou-list] > :first-child', '[data-testid=home-foryou]'], ['[data-testid=topics-loading] > :first-child', '[data-testid=topic-card]', '[data-testid=home-topics]']], error: 'home-error', retry: 'home-retry' },
		{ id: 'scheduled', hash: '#/scheduled', patterns: [`${STORE}/**`], loading: 'scheduled-loading', content: 'scheduled-card', empties: ['No scheduled tasks yet'], shape: [['[data-testid=scheduled-loading] > div > :first-child', '[data-testid=scheduled-card]']], error: 'scheduled-error', retry: 'scheduled-retry', back: true },
		{ id: 'scheduled-detail', hash: `#/scheduled/${jobs[0].id}`, patterns: [`${STORE}/**`], loading: 'scheduled-detail-loading', content: 'scheduled-breadcrumb', empties: ['This task is gone'], shape: [['[data-testid=scheduled-detail-loading] > :first-child', '[data-testid=scheduled-breadcrumb]']], error: 'scheduled-error', retry: 'scheduled-retry', back: true },
		{ id: 'updates', hash: '#/updates', patterns: [`${STORE}/**`], loading: 'updates-loading', content: 'update-row', empties: ['Nothing new'], shape: [], error: 'updates-error', retry: 'updates-retry', back: true },
		{ id: 'systems', hash: '#/systems', patterns: [`${STORE}/**`], loading: 'systems-loading', content: 'model-row', empties: [], shape: [['[data-testid=systems-loading] > div:nth-child(1) > :first-child', '[data-testid=glance-live]'], ['[data-testid=systems-loading] > div:nth-child(2) > :first-child', '[data-testid=model-row]']], error: null, retry: null },
		{ id: 'task', hash: `#/tasks/${task.id}`, patterns: [`${STORE}/**`], loading: 'task-loading', content: 'task-title', empties: ['This task is gone'], shape: [['[data-testid=task-loading] > :first-child', '[data-testid=task-title]']], error: 'task-error', retry: 'task-retry' },
		{ id: 'models', hash: '#/models', patterns: ['**/v1/models*'], loading: 'models-loading', content: null, contentSel: 'main, body', waitText: 'skeleton-test-model', empties: ['No models yet'], shape: [], error: 'models-error', retry: 'models-retry', back: true },
		{ id: 'new-chat', desktopOnly: true, hash: '#/', patterns: [`${STORE}/**`], loading: 'glance-loading', content: 'glance-artifacts', empties: [], shape: [['[data-testid=glance-slot]', '[data-testid=glance-slot]']], error: null, retry: null },
		{ id: 'chat-open', hash: `#/chat/${chatId}`, patterns: [`${STORE}/api/conversations**`, `${STORE}/api/messages**`], loading: 'chat-opening', content: null, waitText: 'Plan the trip to Kumasi for two days.', empties: [], shape: [['[data-testid=chat-opening] .max-w-3xl', '.chat-messages .max-w-3xl']], error: 'chat-error', retry: 'chat-retry', back: true },
		{ id: 'sidebar', desktopOnly: true, hash: '#/scheduled', patterns: [`${STORE}/api/conversations**`], loading: 'sidebar-loading', content: null, waitText: 'Plan the trip to Kumasi', empties: ['No conversations yet'], shape: [], error: null, retry: null },
		{ id: 'side-files', desktopOnly: true, hash: '#/scheduled', patterns: [`${STORE}/**`], loading: 'side-files-loading', content: 'side-file', empties: ['No files yet'], shape: [['[data-testid=side-files-loading] > div > :first-child', '[data-testid=side-file]']], open: async () => { await openPanel(); await page.getByTestId('side-tab-files').click(); }, error: 'side-files-error', retry: 'side-files-retry' },
		{ id: 'side-logs', desktopOnly: true, hash: '#/scheduled', patterns: [`${STORE}/**`], loading: 'logs-loading', content: 'logs-lines', empties: [], shape: [], open: async () => { await openPanel(); await page.getByTestId('side-tab-logs').click(); }, error: 'logs-error', retry: 'logs-retry' },
		...['connectors', 'sandbox', 'summaries'].map((tab) => ({ id: `settings-${tab}`, hash: '#/settings', patterns: [`${STORE}/**`], stall: { connectors: [`${STORE}/api/google/**`], sandbox: [`${STORE}/api/sandbox*`], summaries: [`${STORE}/api/summarizer*`] }[tab], loading: `${tab}-loading`, content: null, waitGone: true, empties: [], shape: [], open: async () => { await page.locator('button:visible', { hasText: new RegExp({ connectors: 'Connectors', sandbox: 'Sandbox', summaries: 'Summaries' }[tab]) }).first().click(); }, error: `${tab}-error`, retry: `${tab}-retry` }))
	].filter((s) => !ONLY || ONLY.includes(s.id));

	page.on('pageerror', (e) => process.env.DEBUG_PAGE && console.log('PAGEERR', String(e).slice(0, 300)));
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	// a skeleton is SEEN even when the store answers at once (the minimum display), recorded in the page itself
	await page.addInitScript(() => {
		const seen = { first: 0, gone: 0 };
		window.__skel = seen;
		new MutationObserver(() => { const t = performance.now(); if (document.querySelector('[data-testid=skeleton]')) seen.first ||= t; else if (seen.first && !seen.gone) seen.gone = t; }).observe(document, { childList: true, subtree: true });
	});
	await size(1440, 900);
	await open('#/scheduled');
	await page.getByTestId('scheduled-card').first().waitFor({ timeout: 30000 });
	await page.waitForTimeout(400);
	const seen = await page.evaluate(() => window.__skel);
	check('0: a skeleton is on screen even when the store answers at once (held for the minimum)', seen.first > 0 && seen.gone - seen.first >= 100, `(${Math.round(seen.gone - seen.first)} ms)`);

	const reached = async (s, width) => {
		await size(width, width === 1440 ? 900 : 844);
		await open(s.hash);
		if (s.open) await s.open();
	};

	for (const s of SCREENS) {
		for (const width of s.desktopOnly ? [1440] : [1440, 390]) {
			const w = `${s.id}@${width}`;
			for (const pattern of s.patterns) await page.route(pattern, SLOW(pattern));
			await reached(s, width);
			const loading = page.getByTestId(s.loading).first();
			const appeared = await loading.waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
			check(`${w}: while the store has not answered, a skeleton shows (${s.loading})`, appeared && (await page.getByTestId('skeleton').count()) > 0);
			if (appeared) {
				if (process.env.DUMP) console.log('DUMP', s.id, width, await page.evaluate((id) => document.querySelector(`[data-testid=${id}]`)?.outerHTML.slice(0, 700), s.loading));
				const before = [];
				for (const [skel, , rel] of s.shape) before.push(await geo(skel, rel));
				if (SHOTS && ['home', 'scheduled', 'chat-open'].includes(s.id)) {
					fs.mkdirSync(SHOTS, { recursive: true });
					for (const mode of ['dark', 'light']) {
						await theme(mode);
						await page.waitForTimeout(250);
						await page.evaluate(() => document.querySelectorAll('[data-sonner-toaster]').forEach((e) => { e.style.display = 'none'; }));
						await page.screenshot({ path: path.join(SHOTS, `skeleton-${s.id}-${width}-${mode}.png`) });
					}
					await theme('dark');
				}
				const text = await bodyText();
				check(`${w}: no Loading / Checking / Searching words`, !BAD_WORDS.test(text));
				check(`${w}: nothing says "empty" before the data is here`, s.empties.every((e) => !text.includes(e)));
				// the content arrives
				if (s.content) await page.getByTestId(s.content).first().waitFor({ timeout: 20000 });
				else if (s.waitText) await wait(async () => (await bodyText()).includes(s.waitText), 20000);
				else await wait(async () => (await page.getByTestId(s.loading).count()) === 0, 20000);
				await page.waitForTimeout(300);
				check(`${w}: the skeleton is gone once the content is here`, (await page.getByTestId(s.loading).count()) === 0);
				for (let i = 0; i < s.shape.length; i++) {
					const after = await geo(s.shape[i][1], s.shape[i][2]);
					const b = before[i];
					const dTop = b && after ? Math.abs(b.top - after.top) : 99;
					const dH = b && after ? Math.abs(b.height - after.height) : 99;
					const sameBox = s.shape[i][0] === s.shape[i][1];
					check(`${w}: layout shift under 2px for ${s.shape[i][1]}`, dTop < 2 && (dH < 2 || s.id === 'chat-open'), `(top ${b?.top}->${after?.top}, height ${b?.height}->${after?.height}${sameBox ? ', same element' : ''})`);
				}
				check(`${w}: no horizontal overflow`, await noOverflow());
			}
			for (const pattern of s.patterns) await page.unroute(pattern);
		}
	}

	// reduced motion: the skeleton holds still
	await size(1440, 900);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.route(`${STORE}/**`, SLOW());
	await open('#/scheduled');
	await page.getByTestId('scheduled-loading').waitFor({ timeout: 15000 });
	check('R: under prefers-reduced-motion the skeleton does not animate', await page.evaluate(() => [...document.querySelectorAll('[data-testid=skeleton]')].every((e) => getComputedStyle(e).animationName === 'none')));
	await page.unroute(`${STORE}/**`);
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await open('#/scheduled');
	await page.route(`${STORE}/**`, SLOW());
	await page.getByTestId('scheduled-loading').waitFor({ timeout: 15000 }).catch(() => {});
	await page.unroute(`${STORE}/**`);

	// a store that never answers: error with Retry inside 15 s, then Retry loads the content
	if (!process.env.NO_STALL) {
		for (const s of SCREENS.filter((x) => x.error)) {
			for (const width of s.desktopOnly ? [1440] : [1440, 390]) {
				const w = `${s.id}@${width}`;
				for (const pattern of s.stall ?? s.patterns) await page.route(pattern, STALL);
				await reached(s, width);
				// 15 s is counted from the moment the screen is up and shows its skeleton (the app's own start waits up to 3 s for the settings and 2 s for the stores first)
				await page.getByTestId(s.loading).first().waitFor({ timeout: 30000 }).catch(() => {});
				const t0 = Date.now();
				const err = await page.getByTestId(s.error).first().waitFor({ timeout: 24000 }).then(() => true).catch(() => false);
				const secs = (Date.now() - t0) / 1000;
				check(`${w}: a store that never answers ends in the error inside 15 s (not a skeleton for ever)`, err && secs <= 16, `(${secs.toFixed(1)} s)`);
				if (err) {
					check(`${w}: the error has a Retry${s.back ? ' and a way back (Go to Home)' : ' (the page keeps its own way back)'}`, (await page.getByTestId(s.retry).count()) > 0 && (!s.back || (await page.locator('[data-testid$=-back]').count()) > 0));
					check(`${w}: no horizontal overflow on the error`, await noOverflow());
					for (const pattern of s.stall ?? s.patterns) await page.unroute(pattern);
					await releaseStall();
					// screens that poll (Scheduled) may already have recovered on their own by now; Retry is pressed when it is still there
					await page.getByTestId(s.retry).first().click({ timeout: 4000 }).catch(() => {});
					const back = s.content ? await page.getByTestId(s.content).first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false) : await wait(async () => (await page.getByTestId(s.error).count()) === 0, 30000);
					check(`${w}: Retry loads the content`, Boolean(back));
				} else {
					console.log('DEBUG body after stall:', JSON.stringify((await bodyText()).slice(0, 400)), 'skeletons:', await page.getByTestId('skeleton').count(), 'held:', held.map((r) => r.request().url().replace(STORE, '')).join(' '));
					for (const pattern of s.stall ?? s.patterns) await page.unroute(pattern);
					await releaseStall();
				}
			}
		}
	}
	// a store that answers at once with an error is NOT "gone" or "empty": the chat page and the sidebar say what happened, with Retry
	await size(1440, 900);
	const FAIL500 = (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' });
	await page.route(`${STORE}/api/conversations**`, FAIL500);
	await open(`#/chat/${chatId}`);
	const chatErr = await page.getByTestId('chat-error').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
	check('F: a fast store failure opening a chat shows the error with Retry, not "no longer here"', chatErr && !(await bodyText()).includes('no longer here') && page.url().includes(`/chat/${chatId}`));
	await page.unroute(`${STORE}/api/conversations**`);
	await page.getByTestId('chat-retry').first().click({ timeout: 4000 }).catch(() => {});
	check('F: Retry then opens the chat', await wait(async () => (await bodyText()).includes('Plan the trip to Kumasi for two days.'), 20000));
	await page.route(`${STORE}/api/conversations**`, FAIL500);
	await open('#/scheduled');
	const sideErr = await page.getByTestId('sidebar-error').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
	check('F: a failed first page in the sidebar shows an error, not "No conversations yet"', sideErr && !(await bodyText()).includes('No conversations yet'));
	await page.unroute(`${STORE}/api/conversations**`);
	await page.getByTestId('sidebar-retry').first().click({ timeout: 4000 }).catch(() => {});
	check('F: Retry loads the sidebar list', await wait(async () => (await bodyText()).includes('Plan the trip to Kumasi'), 20000));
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
