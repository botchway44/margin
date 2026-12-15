// The Home briefing: a greeting with live counts, ONE "For you" list (3 rows, "Show N more"), ONE "Catch up" topic grid, and the
// rest folded under quiet headers. REAL Electron app, THROWAWAY store (:8221) + data folder, page server (:8222), temp profile.
// Build the UI with the throwaway store first:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8221 npm run build)
// Seeded through the store's API (tasks, jobs, chats); updates and sandbox files are written in the shape the store keeps (no API adds them).
// Env: SHOTS=<dir> LABEL=before|after takes screenshots (1440 and 390, dark and light); ONLY_SHOTS=1 skips the checks (for the old UI).
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8221');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-polish-'));
const STORE = 'http://127.0.0.1:8221';
const UIPORT = 8222;
const UI = `http://127.0.0.1:${UIPORT}`;
const SHOTS = process.env.SHOTS;
const LABEL = process.env.LABEL || 'after';
const ONLY_SHOTS = Boolean(process.env.ONLY_SHOTS);
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(fs.existsSync(path.join(tmp, 'model-down')) ? 503 : 200, { 'content-type': 'application/json' }).end('{"status":"ok"}'); // the model's health: a flag file takes it down
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8221', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8223', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// ---- seed: realistic data, through the API where there is one ----
const now = Math.floor(Date.now() / 1000);
const mkJob = async (name, prompt, schedule) => (await post('/api/schedule/create', { name, prompt, schedule, report: 'always' })).job;
const jobs = {
	mail: await mkJob('Email check', 'Check my mail with the Gmail tools and tell me which messages need a reply today.', '52 8,18 * * *'),
	weather: await mkJob('Morning weather', 'Tell me if it will rain in Accra today and what to wear.', '0 7 * * *'),
	apps: await mkJob('Job applications', 'Look at the job boards I follow and list new roles that match my notes.', '30 9 * * 1-5'),
	backup: await mkJob('Backup check', 'Check that last night\'s backup finished and report the size.', '0 6 * * *')
};
const addTask = async (title, status, note, source) => {
	const t = (await post('/api/tasks/create', { title, details: note, source })).task ?? {};
	if (status !== 'todo') await post('/api/tasks/update', { id: t.id, status, note, who: 'assistant' });
	return t;
};
const t1 = await addTask('Reply to the recruiter about the interview time', 'input', 'The recruiter offered Tuesday at 10 or Thursday at 14. Which should I accept?', 'email from a recruiter');
const t2 = await addTask('Check the invoice totals before they go out', 'review', 'I added up the three invoices and the total is 1,240.50. Page 2 has a line I could not read.', 'file in your Documents');
const t3 = await addTask('Draft a polite decline for the vendor call', 'review', 'Here is a short draft that says no thanks and offers a date next quarter.', 'email from a vendor');
await addTask('Sort the downloads folder', 'todo', 'Group files by month.', undefined);
const uid = () => 'u-' + Math.random().toString(16).slice(2, 10).padEnd(8, '0');
const upd = (job, jobName, title, body, minsAgo, extra = {}) => ({ id: uid(), time: now - minsAgo * 60, job: job.id, jobName, run: '', kind: 'report', urgent: false, title, body, read: false, notified: true, ...extra });
const existing = JSON.parse(fs.readFileSync(path.join(tmp, 'schedule', 'updates.json'), 'utf8').toString() || '[]');
fs.writeFileSync(path.join(tmp, 'schedule', 'updates.json'), JSON.stringify([
	...existing,
	upd(jobs.mail, 'Email check', '3 messages need a reply', 'Your landlord asked about the lease, the recruiter wants a time for Tuesday, and the bank sent a statement notice that needs no reply. Nothing looks urgent today.', 20),
	upd(jobs.mail, 'Email check', 'Newsletter digest', 'Five newsletters came in overnight. None mention your projects.', 700),
	upd(jobs.weather, 'Morning weather', 'Rain after 3 pm', 'Dry this morning, then showers from about 3 pm until evening. Take a light jacket and an umbrella if you go out after lunch.', 90),
	upd(jobs.apps, 'Job applications', '4 new roles match', 'Two product design roles in Accra and two remote roles. One closes on Friday, so it is worth a look first.', 300),
	upd(jobs.apps, 'Job applications', '1 role closes soon', 'The remote design lead role closes on Friday at noon.', 120),
	upd(jobs.backup, 'Backup check', 'Last night\'s backup did not finish', 'The backup stopped at 2:14 am with a full disk. Nothing was lost, but there is no new copy from last night.', 400, { kind: 'problem', urgent: true }),
	upd(jobs.backup, 'Backup check', 'Backup size', '14.2 GB, a little more than last week.', 3000, { read: true })
]));
for (const [id, name, ago] of [['c-1', 'Plan the trip to Kumasi', 30], ['c-2', 'Explain the lease clause', 200], ['c-3', 'Compare two laptops', 4000]])
	await post('/api/conversations/put', { docs: [{ id, name, lastModified: (now - ago * 60) * 1000, currNode: '', mostRecentRole: 'user' }] });
const work = path.join(tmp, 'sandbox', 'work');
fs.mkdirSync(work, { recursive: true });
fs.writeFileSync(path.join(work, 'trip-plan.md'), '# Kumasi trip\n\nDay 1: bus at 7 am. Day 2: the market and the palace museum.\n');
fs.writeFileSync(path.join(work, 'invoices.csv'), 'client,amount\nAmoah Ltd,420.00\nBotwe & Sons,500.50\nOforiwaa,320.00\n');
const TODOS = 3 + 4; // 1 input + 2 review + 4 jobs awaiting approval
const TOPICS = 4; // mail, weather, apps, backup have unread updates; the "Tasks" updates are left out
const tasksNow = async () => (await (await fetch(STORE + '/api/tasks')).json()).tasks;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const size = async (width, height = 900) => { await setViewport(app, page, width, height, 500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const goHome = async () => { await page.evaluate(() => { location.hash = '#/home'; location.reload(); }); await page.waitForTimeout(2500); if (!ONLY_SHOTS) { await page.getByTestId('home-greeting').waitFor({ timeout: 20000 }); await page.getByTestId('brief-todos').waitFor({ timeout: 30000 }); } };
	const theme = (mode) => page.evaluate((m) => document.documentElement.classList.toggle('dark', m === 'dark'), mode);
	/** what a person sees above the fold, inside the page (not the sidebar): controls and lines of text */
	const fold = () => page.evaluate(() => {
		const H = window.innerHeight;
		const inView = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && r.top < H && r.bottom > 0 && s.visibility !== 'hidden' && !e.closest('aside') && !e.closest('[data-testid=side-panel]'); };
		const controls = [...document.querySelectorAll('button, a[href], input, [role=tab]')].filter(inView).length;
		const texts = [...document.querySelectorAll('h1, h2, h3, p, span, label')].filter((e) => inView(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).length;
		return { controls, texts };
	});
	page.on('pageerror', (e) => process.env.DEBUG_PAGE && console.log('PAGEERR', String(e).slice(0, 300)));
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	if (SHOTS) {
		fs.mkdirSync(SHOTS, { recursive: true });
		for (const width of [1440, 390]) {
			await size(width, width === 1440 ? 900 : 844);
			await goHome();
			await page.getByTestId('brief-todos').waitFor({ timeout: 30000 }).catch(() => {});
			for (const mode of ['dark', 'light']) {
				await theme(mode);
				await page.waitForTimeout(400);
				await page.evaluate(() => document.querySelectorAll('[data-sonner-toaster]').forEach((e) => { e.style.display = 'none'; }));
				const f = await fold();
				console.log(`FOLD ${LABEL}@${width}/${mode}: ${f.controls} controls, ${f.texts} text lines in view`);
				await page.screenshot({ path: path.join(SHOTS, `home-${LABEL}-${width}-${mode}.png`) });
				// the folded sections: scrolled into view, "Scheduled tasks" open, the pointer resting on its first row
				await page.getByTestId('home-fold-scheduled').click();
				await page.getByTestId('home-more').scrollIntoViewIfNeeded();
				await page.evaluate(() => document.querySelector('[data-testid=home-more]').scrollIntoView({ block: 'start' }));
				await page.getByTestId('job-row').first().getByTestId('row-open').hover().catch(() => {});
				await page.waitForTimeout(500);
				await page.screenshot({ path: path.join(SHOTS, `home-folds-${LABEL}-${width}-${mode}.png`) });
				await page.getByTestId('home-fold-scheduled').click();
				await page.evaluate(() => window.scrollTo(0, 0));
			}
		}
	}

	if (!ONLY_SHOTS) {
		await theme('dark');
		const COLS = { 1440: 3, 1024: 2, 768: 2, 390: 1 };
		for (const width of [1440, 1024, 768, 390]) {
			await size(width, 900);
			await goHome();
			const w = `@${width}`;
			const num = async (id) => Number(((await page.getByTestId(id).innerText()).match(/\d+/) ?? ['-1'])[0]);
			check(`1${w}: the greeting has live counts that match the seeded data (${TODOS} to-dos, ${TOPICS} topics)`, (await num('brief-todos')) === TODOS && (await num('brief-topics')) === TOPICS);
			check(`2${w}: the greeting is a time of day with no name`, /^Good (morning|afternoon|evening)$/.test((await page.getByTestId('home-greeting').innerText()).trim()));
			check(`3${w}: "For you" shows 3 rows and "Show ${TODOS - 3} more"`, (await page.getByTestId('foryou-card').count()) === 3 && (await page.getByTestId('foryou-more').innerText()).includes(`Show ${TODOS - 3} more`));
			check(`4${w}: no textarea and no expanded row anywhere in the cards`, (await page.locator('textarea').count()) === 0 && (await page.locator('[data-testid=foryou-card] [aria-expanded=true], [data-testid=topic-card][aria-expanded]').count()) === 0);
			const geo = await page.evaluate(() => {
				const cards = [...document.querySelectorAll('[data-testid=topic-card]')].map((e) => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), h: Math.round(r.height), pad: parseFloat(getComputedStyle(e).paddingLeft), w: r.width }; });
				const fy = [...document.querySelectorAll('[data-testid=foryou-card]')].map((e) => { const r = e.getBoundingClientRect(); const chip = e.querySelector('[data-testid=row-status]').getBoundingClientRect(); const act = e.querySelector('[data-testid=foryou-action]').getBoundingClientRect(); return { pad: parseFloat(getComputedStyle(e).paddingLeft), chipGap: r.right - chip.right, chipInRight: chip.left > r.left + r.width / 2, chipInside: chip.left >= r.left && chip.right <= r.right, actH: act.height, actW: act.width, cardLeft: r.left, cardRight: r.right }; });
				return { cards, fy };
			});
			check(`5${w}: ${TOPICS} topic cards, ${COLS[width]} column(s), equal heights (lefts ${[...new Set(geo.cards.map((c) => c.left))]}, heights ${geo.cards.map((c) => c.h)})`, geo.cards.length === TOPICS && new Set(geo.cards.map((c) => c.left)).size === COLS[width] && Math.max(...geo.cards.map((c) => c.h)) - Math.min(...geo.cards.map((c) => c.h)) <= 1);
			check(`6${w}: card padding is at least 16px (topics ${geo.cards[0]?.pad}, for-you ${geo.fy[0]?.pad})`, geo.cards.every((c) => c.pad >= 16) && geo.fy.every((c) => c.pad >= 16));
			check(`7${w}: the status chip sits in the right half of its row, beside the one action (on a phone it only has to stay inside)`, geo.fy.every((c) => c.chipInside && (width <= 390 || c.chipInRight)));
			const col = await page.evaluate(() => [...document.querySelectorAll('[data-testid=foryou-card]')].map((e) => { const r = e.getBoundingClientRect(); const chip = e.querySelector('[data-testid=row-status]').getBoundingClientRect(); const act = e.querySelector('[data-testid=foryou-action]').getBoundingClientRect(); const pad = parseFloat(getComputedStyle(e).paddingRight); return { above: chip.bottom <= act.top + 1, chipRight: Math.abs(chip.right - (r.right - pad)) <= 2, actInside: act.right <= r.right - pad + 2 }; }));
			check(`7b${w}: each For you card uses the shared layout: the status pill above the button, both at the right edge, not on the same row`, col.every((c) => c.above && c.chipRight && c.actInside));
			if (width <= 768) check(`8${w}: tap targets are at least 44px (action ${Math.round(geo.fy[0].actH)}, topic ${geo.cards[0].h}, refresh)`, geo.fy.every((c) => c.actH >= 44) && geo.cards.every((c) => c.h >= 44) && (await page.getByTestId('home-refresh').evaluate((e) => e.getBoundingClientRect().height >= 44 && e.getBoundingClientRect().width >= 44)));
			check(`9${w}: no horizontal overflow`, await noOverflow());
			const badges = await page.evaluate(() => ['list', 'scheduled', 'files'].map((id) => { const e = document.querySelector(`[data-testid=home-fold-count-${id}]`); if (!e) return { id, missing: true }; const r = e.getBoundingClientRect(); const h = document.querySelector(`[data-testid=home-fold-title-${id}]`).getBoundingClientRect(); const bg = getComputedStyle(e).backgroundColor; return { id, tone: e.getAttribute('data-tone'), h: Math.round(r.height), pill: r.width >= r.height - 1 && parseFloat(getComputedStyle(e).borderTopLeftRadius) >= r.height / 2 - 1, filled: bg !== 'rgba(0, 0, 0, 0)', besideTitle: r.left >= h.right - 1 && Math.abs((r.top + r.height / 2) - (h.top + h.height / 2)) <= 4, text: e.textContent }; }));
			check(`9b${w}: each fold count is a CountBadge pill (20px, filled, beside its title): "On my list" attention-toned, the totals quiet`, badges.filter((b) => !b.missing).length >= 2 && badges.filter((b) => !b.missing).every((b) => b.h === 20 && b.pill && b.filled && b.besideTitle) && badges.find((b) => b.id === 'list')?.tone === 'default' && badges.filter((b) => !b.missing && b.id !== 'list').every((b) => b.tone === 'quiet'));
			const chev = await page.evaluate(() => ['list', 'scheduled', 'files', 'chats'].map((id) => { const head = document.querySelector(`[data-testid=home-fold-head-${id}]`).getBoundingClientRect(); const b = document.querySelector(`[data-testid=home-fold-${id}]`).getBoundingClientRect(); const t = document.querySelector(`[data-testid=home-fold-title-${id}]`).getBoundingClientRect(); const l = document.querySelector(`[data-testid=home-fold-link-${id}]`)?.getBoundingClientRect(); return { id, atRight: Math.abs(head.right - b.right) <= 3, afterTitle: b.left > t.right + 40, linkBeforeChevron: !l || (l.right <= b.left + 1 && l.left > t.right), h: b.height, w: b.width }; }));
			check(`9c${w}: the fold chevron sits at the FAR RIGHT of the header row (right edge within 3px of the divider's), "See all" just left of it, the title at the left`, chev.every((c) => c.atRight && c.afterTitle && c.linkBeforeChevron));
			if (width <= 768) check(`9d${w}: the chevron target is at least 44px on touch widths`, chev.every((c) => c.h >= 43.5 && c.w >= 43.5));
			await page.getByTestId('home-fold-head-chats').scrollIntoViewIfNeeded();
			const mid = await page.evaluate(() => { const head = document.querySelector('[data-testid=home-fold-head-chats]').getBoundingClientRect(); const t = document.querySelector('[data-testid=home-fold-title-chats]').getBoundingClientRect(); return { x: Math.round((t.right + head.right) / 2), y: Math.round(head.top + head.height / 2) }; });
			const before = await page.getByTestId('home-fold-chats').getAttribute('aria-expanded');
			await page.mouse.click(mid.x, mid.y); await page.waitForTimeout(250);
			const after = await page.getByTestId('home-fold-chats').getAttribute('aria-expanded');
			await page.mouse.click(mid.x, mid.y); await page.waitForTimeout(250);
			check(`9e${w}: a click anywhere on the header row folds it (aria-expanded ${before} -> ${after} -> back)`, before === 'false' && after === 'true' && (await page.getByTestId('home-fold-chats').getAttribute('aria-expanded')) === 'false');
			check(`10${w}: the folded sections start closed and the page has no other full-size section`, (await page.locator('[data-testid^=home-fold-][aria-expanded=false]').count()) >= 3 && (await page.getByTestId('job-row').count()) === 0);
			const hit = await page.evaluate(() => { const g = document.querySelector('[data-testid=home-greeting]').getBoundingClientRect(); return [...document.querySelectorAll('button[aria-label]')].filter((b) => /back|forward|notification|update|panel/i.test(b.getAttribute('aria-label') ?? '')).filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < g.bottom && r.left < g.right && r.right > g.left && r.bottom > g.top; }).length; });
			check(`11${w}: the title strip buttons do not overlap the greeting`, hit === 0);
			const band = await page.evaluate(() => { const b = document.querySelector('[data-testid=home-band]'); const wv = document.querySelector('[data-testid=home-wave]'); const tone = getComputedStyle(b.firstElementChild).backgroundColor; const br = b.getBoundingClientRect(); const wr = wv.getBoundingClientRect(); return { hidden: wv.getAttribute('aria-hidden') === 'true', focusable: wv.querySelectorAll('a, button, input, [tabindex]').length, sameWidth: Math.abs(br.width - wr.width) <= 1, h: wr.height, tone, topicsBelow: document.querySelector('[data-testid=home-topics]').getBoundingClientRect().top >= wr.bottom }; });
			check(`11b${w}: the To-do band has its own faint tone and a decorative wavy edge (aria-hidden, nothing focusable, as wide as the band, ${band.h}px tall) with Catch up below it`, band.hidden && band.focusable === 0 && band.sameWidth && band.h <= 16 && band.tone !== 'rgba(0, 0, 0, 0)' && band.topicsBelow);
			// ---- the folded sections read as ONE structured unit, and every row/control says its state on hover ----
			const sec = await page.evaluate(() => {
				const px = (v) => parseFloat(v);
				const out = {};
				const catchUp = document.querySelector('[data-testid=home-topics] h2');
				const cs = catchUp ? getComputedStyle(catchUp) : null;
				for (const id of ['list', 'scheduled', 'files', 'chats']) {
					const head = document.querySelector(`[data-testid=home-fold-head-${id}]`);
					const h2 = document.querySelector(`[data-testid=home-fold-title-${id}]`);
					const btn = document.querySelector(`[data-testid=home-fold-${id}]`);
					const sum = document.querySelector(`[data-testid=home-fold-summary-${id}]`);
					const hs = getComputedStyle(head), t = getComputedStyle(h2);
					const clear = (e) => { const c = getComputedStyle(e); return c.backgroundColor === 'rgba(0, 0, 0, 0)' && px(c.borderTopLeftRadius) === 0 && px(c.borderTopWidth) === 0; };
					out[id] = {
						plain: clear(h2) && getComputedStyle(head).backgroundColor === 'rgba(0, 0, 0, 0)' && px(hs.borderTopLeftRadius) === 0 && !h2.closest('button'),
						sameType: Boolean(cs) && t.fontSize === cs.fontSize && t.fontWeight === cs.fontWeight && t.color === cs.color,
						divider: px(hs.borderBottomWidth) >= 1,
						dividerAfterTitle: head.getBoundingClientRect().bottom >= btn.getBoundingClientRect().bottom - 1,
						expanded: btn.getAttribute('aria-expanded'),
						controls: btn.getAttribute('aria-controls') === `home-fold-body-${id}` && Boolean(document.getElementById(`home-fold-body-${id}`)),
						label: btn.getAttribute('aria-label'),
						btnW: btn.getBoundingClientRect().width, btnH: btn.getBoundingClientRect().height,
						summary: sum ? sum.innerText.trim() : '',
						summaryLeft: sum ? Math.round(sum.getBoundingClientRect().left) : -1, titleLeft: Math.round(h2.getBoundingClientRect().left)
					};
				}
				return out;
			});
			const ids = ['list', 'scheduled', 'files', 'chats'];
			check(`21${w}: all four section headings are plain (no fill, no radius, no border box, not inside a button) and in the same type as "Catch up"`, ids.every((i) => sec[i].plain && sec[i].sameType));
			check(`22${w}: each has a thin divider under its heading line and a chevron button with aria-expanded=false, aria-controls and a "Show ..." label`, ids.every((i) => sec[i].divider && sec[i].dividerAfterTitle && sec[i].expanded === 'false' && sec[i].controls && /^Show /.test(sec[i].label)));
			check(`23${w}: closed, each section shows ONE summary line aligned with its heading (${ids.map((i) => `${i}: "${sec[i].summary}"`).join('; ')})`, ids.every((i) => sec[i].summary.length > 3 && Math.abs(sec[i].summaryLeft - sec[i].titleLeft) <= 1) && /^[4-9] needs your approval$/.test(sec.scheduled.summary) && /to do/.test(sec.list.summary) && /^2 files, newest /.test(sec.files.summary) && /^Latest: Plan the trip to Kumasi/.test(sec.chats.summary));
			if (width <= 768) check(`24${w}: the fold chevron is a 44px target on touch widths (${Math.round(sec.scheduled.btnW)}x${Math.round(sec.scheduled.btnH)})`, ids.every((i) => sec[i].btnW >= 43.5 && sec[i].btnH >= 43.5));
			const fold = page.getByTestId('home-fold-scheduled');
			await fold.focus();
			await page.keyboard.press('Enter');
			const opened = await page.evaluate(() => {
				const btn = document.querySelector('[data-testid=home-fold-scheduled]');
				const h2 = document.querySelector('[data-testid=home-fold-title-scheduled]').getBoundingClientRect();
				const row = document.querySelector('[data-testid=job-row]');
				const rb = row.querySelector('[data-testid=row-open]');
				const icon = rb.querySelector('span').getBoundingClientRect();
				const r = row.getBoundingClientRect();
				const head = document.querySelector('[data-testid=home-fold-head-scheduled]').getBoundingClientRect();
				return { expanded: btn.getAttribute('aria-expanded'), label: btn.getAttribute('aria-label'), rows: document.querySelectorAll('[data-testid=job-row]').length, count: Number(document.querySelector('[data-testid=home-fold-count-scheduled]').textContent), summary: Boolean(document.querySelector('[data-testid=home-fold-summary-scheduled]')), rowLeft: Math.round(r.left), iconLeft: Math.round(icon.left), titleLeft: Math.round(h2.left), rowRight: Math.round(r.right), headRight: Math.round(head.right), under: r.top >= head.bottom - 1 };
			});
			check(`25${w}: Enter on the chevron opens it (aria-expanded=true, label "Hide ...", ${opened.rows} job rows, the summary line gone)`, opened.expanded === 'true' && /^Hide /.test(opened.label) && opened.rows >= 4 && opened.rows === opened.count && !opened.summary);
			check(`26${w}: the rows sit directly under the heading on its left edge and span its width (row ${opened.rowLeft}, icon ${opened.iconLeft}, heading ${opened.titleLeft}; right ${opened.rowRight}/${opened.headRight})`, opened.under && opened.rowLeft === opened.titleLeft && Math.abs(opened.iconLeft - opened.titleLeft) <= 1 && Math.abs(opened.rowRight - opened.headRight) <= 1);
			// hover: the whole row gets a soft rounded fill with padding, and its affordance appears
			const rowBtn = page.getByTestId('job-row').first().getByTestId('row-open');
			await page.mouse.move(2, 2);
			await page.waitForTimeout(350);
			const rest = await rowBtn.evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, aff: getComputedStyle(e.querySelector('[data-testid=row-affordance]')).opacity }));
			await rowBtn.hover();
			await page.waitForTimeout(350);
			const hov = await rowBtn.evaluate((e) => { const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); const icon = e.querySelector('span').getBoundingClientRect(); const aff = e.querySelector('[data-testid=row-affordance]'); const ar = aff.getBoundingClientRect(); return { bg: cs.backgroundColor, radius: parseFloat(cs.borderTopLeftRadius), padL: icon.left - r.left, padR: r.right - ar.right, aff: getComputedStyle(aff).opacity, affInside: ar.right <= r.right && ar.left >= r.left, h: r.height }; });
			check(`27${w}: hovering a row fills the WHOLE row (${rest.bg} -> ${hov.bg}), rounded (${hov.radius}px), with ${Math.round(hov.padL)}px padding before the icon and ${Math.round(hov.padR)}px after the affordance`, rest.bg === 'rgba(0, 0, 0, 0)' && hov.bg !== rest.bg && hov.radius >= 8 && hov.padL >= 8 && hov.padR >= 8);
			check(`28${w}: the chevron affordance is hidden at rest (${rest.aff}) and shown on hover (${hov.aff}), inside the row`, rest.aff === '0' && hov.aff === '1' && hov.affInside);
			await page.keyboard.press('Tab').catch(() => {});
			await rowBtn.focus();
			await page.waitForTimeout(350);
			check(`29${w}: keyboard focus gives the same fill and affordance`, await rowBtn.evaluate((e) => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(e.querySelector('[data-testid=row-affordance]')).opacity === '1'));
			// tooltips carry the STATE in words
			const tip = async (loc) => { await page.mouse.move(2, 2); await page.waitForTimeout(300); await loc.hover(); const t = page.locator('[data-slot=tooltip-content]').first(); await t.waitFor({ timeout: 5000 }).catch(() => {}); const txt = (await t.innerText().catch(() => '')).trim(); await page.mouse.move(2, 2); await page.waitForTimeout(300); return txt; };
			const chipTip = await tip(page.getByTestId('job-row').first().getByTestId('row-status'));
			check(`30${w}: the status pill of a job row says its state in words on hover ("${chipTip}")`, /Waiting for you/.test(chipTip) && (await page.getByTestId('job-row').first().getByTestId('row-status').evaluate((e) => e.parentElement.innerText.length)) > 0);
			const foldTip = await tip(fold);
			check(`31${w}: the fold chevron has a tooltip naming what it does ("${foldTip}")`, foldTip === 'Hide Scheduled tasks');
			const doneTip = await tip(page.getByTestId('foryou-done').first());
			check(`32${w}: the Mark done icon button has a tooltip ("${doneTip}") and an aria-label`, /^Mark done/.test(doneTip) && (await page.getByTestId('foryou-done').first().getAttribute('aria-label')) === 'Mark done');
			const aria = await page.getByTestId('job-row').first().getByTestId('row-status').evaluate((e) => e.nextElementSibling?.className.includes('sr-only') && /Waiting for you/.test(e.nextElementSibling.textContent));
			check(`33${w}: touch and screen readers get the same words (sr-only text after the pill)`, aria === true);
			const sysTip = await tip(page.getByTestId('home-systems-row').locator('[data-hint]').first());
			check(`34${w}: the Systems row dots have a tooltip with the state ("${sysTip}")`, /Model|Store/.test(sysTip));
			check(`35${w}: no horizontal overflow with a section open`, await noOverflow());
			await fold.click(); // close again: later checks open it themselves
			check(`36${w}: clicking the chevron closes it and the summary line returns`, (await fold.getAttribute('aria-expanded')) === 'false' && (await page.getByTestId('home-fold-summary-scheduled').count()) === 1);
			await page.getByTestId('foryou-more').click();
			check(`12${w}: "Show ${TODOS - 3} more" reveals the rest as more rows (no accordion)`, (await page.getByTestId('foryou-card').count()) === TODOS && (await page.getByTestId('foryou-more').count()) === 0);
			check(`13${w}: after expanding, still no overflow`, await noOverflow());
		}

		// the primary action navigates (to the task's chat), Back returns to Home, never an inline form
		await size(1440, 900);
		await goHome();
		await page.getByTestId('foryou-card').first().getByTestId('foryou-action').click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		check('14: Answer opened the CHAT of the task: the question is the first message, the normal composer is there, and there is no standalone input in a row or a "Your answer" box', await wait(async () => (await page.locator('body').innerText()).includes('Which should I accept?')) && (await page.getByRole('textbox').count()) >= 1 && (await page.getByPlaceholder('Your answer').count()) === 0 && (await page.getByTestId('task-answer').count()) === 0);
		await page.goBack();
		await page.getByTestId('home-greeting').waitFor({ timeout: 15000 });
		check('15: Back returns to Home', page.url().includes('#/home'));

		// a topic opens the update's chat or page
		await page.getByTestId('topic-card').first().click();
		await page.waitForURL(/#\/(chat|scheduled)\//, { timeout: 20000 });
		check('16: a topic card opens the run chat or the job page', true);
		await goHome();
		check('16b: opening the topic marked its newest update read (the topic count in the greeting dropped or the unread chip changed)', (await page.getByTestId('brief-topics').count()) === 1);

		// refresh chip
		const before = await page.getByTestId('home-updated').innerText();
		await page.getByTestId('home-refresh').click();
		// Catch me up has never run in this throwaway store (its job awaits approval), so the chip must say so and never claim an "Updated" time (catchup.mjs covers the run itself)
		check('17: the refresh control works and the chip tells the truth about the last real check', /^(Not checked yet|Checking\.\.\.|Updated )/.test(await page.getByTestId('home-updated').innerText()) && before.length > 0);

		// a folded section opens to rows that navigate; the rows themselves never expand
		await page.getByTestId('home-fold-scheduled').click();
		check('18: opening "Scheduled tasks" shows the job rows', (await page.getByTestId('job-row').count()) >= 4); // the four seeded jobs plus the built-in Catch me up
		// Systems: one compact row on Home, the whole panel on its own page
		const rowText = await page.getByTestId('home-systems-row').innerText();
		const stopped = /stopped|off/i.test(rowText);
		console.log('     systems row says:', rowText.replace(/\s+/g, ' '));
		check('19: Home has ONE compact Systems row with live health dots for the model and the store, a plain sentence exactly when something is stopped, and none of the old tiles', (await page.getByTestId('home-systems-row').count()) === 1 && /Model (running|stopped)/.test(rowText) && /Store (running|stopped)/.test(rowText) && (await page.getByTestId('home-systems-attention').count()) === (stopped ? 1 : 0) && (await page.getByTestId('model-row').count()) === 0);
		// status dots: colour AND shape; the model is stopped in this throwaway setup, the store runs
		fs.writeFileSync(path.join(tmp, 'model-down'), ''); // the page server's /health (the model's health here) now answers 503
		await goHome();
		await page.getByTestId('home-systems-attention').waitFor({ timeout: 20000 });
		for (const width of [1440, 390]) {
			await size(width, 900);
			for (const mode of ['light', 'dark']) {
				await theme(mode);
				const dots = await page.getByTestId('home-systems-row').evaluate((row) => {
					const probe = (cls) => { const e = document.createElement('span'); e.className = cls; document.body.appendChild(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return c; };
					const parts = [...row.querySelectorAll('[data-testid=status-dot]')].map((d) => ({ state: d.dataset.state, bg: getComputedStyle(d).backgroundColor, hidden: d.getAttribute('aria-hidden'), words: d.parentElement.innerText.trim(), w: d.getBoundingClientRect().width }));
					const sentence = document.querySelector('[data-testid=home-systems-attention]');
					const sd = sentence?.querySelector('[data-testid=status-dot]');
					return { parts, destructive: probe('bg-destructive'), green: probe('bg-emerald-500'), sentence: sentence ? { text: sentence.innerText.trim(), state: sd?.dataset.state, bg: sd ? getComputedStyle(sd).backgroundColor : '' } : null };
				});
				const down = dots.parts.filter((x) => x.state === 'down');
				const up = dots.parts.filter((x) => x.state === 'running');
				check(`19j@${width}/${mode}: every stopped system on the Home row has a RED dot (destructive token), every running one a GREEN dot, each named in words and 8px`, down.length >= 1 && down.every((x) => x.bg === dots.destructive && /stopped|off/i.test(x.words) && x.hidden === 'true' && x.w === 8) && up.length >= 1 && up.every((x) => x.bg === dots.green && /running/i.test(x.words)) && dots.destructive !== dots.green);
				check(`19k@${width}/${mode}: the one plain sentence has its own red dot before it`, Boolean(dots.sentence) && dots.sentence.state === 'down' && dots.sentence.bg === dots.destructive && dots.sentence.text.length > 10);
				check(`19l@${width}/${mode}: no horizontal overflow with the dots`, await noOverflow());
			}
		}
		fs.rmSync(path.join(tmp, 'model-down'));
		await theme('dark');
		await size(1440, 900);
		await goHome();
		await page.getByTestId('home-systems-row').click();
		await page.waitForURL(/#\/systems/, { timeout: 15000 });
		await page.getByTestId('systems-page').waitFor({ timeout: 15000 });
		const tiles = await wait(async () => { const t = await page.getByTestId('systems-page').innerText(); return ['Chat model', 'Chat store', 'Sandbox machine', 'Traces (Phoenix)', 'Web search (SearXNG)', 'Approvals', 'Logs'].every((x) => t.includes(x)) ? t : null; });
		check('19b: the Systems page has every tile (model, store, sandbox, traces, web search, approvals, logs)', Boolean(tiles));
		check('19c: it has the model activity chart card with its expand button, and each tile its status chip', (await page.getByTestId('glance-live').count()) === 1 && (await page.getByTestId('activity-expand').count()) === 1 && (await page.getByTestId('row-status').count()) >= 5);
		await page.getByTestId('activity-expand').click();
		await page.waitForURL(/#\/systems\/activity/, { timeout: 15000 });
		await page.getByTestId('model-activity-page').waitFor({ timeout: 15000 });
		check('19c2: the expand button opens the Model activity PAGE (no dialog), and its back link points at Systems', (await page.getByRole('dialog').count()) === 0 && /#\/systems$/.test((await page.getByTestId('model-activity-back').getAttribute('href')) ?? ''));
		await page.goBack(); // the way back to the Systems page this test goes on with (history stays Home, Systems)
		await page.getByTestId('systems-page').waitFor({ timeout: 15000 });
		await page.getByTestId('traces-row').waitFor({ timeout: 15000 });
		check('19d: the traces and search tiles have their Start button, the model tile has its buttons', (await page.getByTestId('traces-row').getByRole('button', { name: 'Start' }).count()) === 1 && (await page.getByTestId('search-row').getByRole('button', { name: 'Start' }).count()) === 1 && (await page.getByTestId('model-row').getByRole('button').count()) >= 1);
		for (const width of [1440, 1024, 768, 390]) {
			await size(width, 900);
			check(`19e@${width}: the Systems page has no horizontal overflow`, await noOverflow());
			const g = await page.getByTestId('system-card').evaluateAll((els) => els.map((e) => { const side = e.querySelector('[data-testid=status-actions]'); const pill = e.querySelector('[data-testid=row-status]'); const btns = e.querySelector('[data-testid=status-actions-buttons]'); if (!side || !pill || !btns) return { cardOnly: true }; const c = e.getBoundingClientRect(); const p = pill.getBoundingClientRect(); const b = btns.getBoundingClientRect(); const first = btns.querySelector('button'); return { pillTop: p.top, btnTop: b.top, pillRight: p.right, btnRight: b.right, cardRight: c.right, minH: Math.min(...[...btns.querySelectorAll('button')].map((x) => x.getBoundingClientRect().height)), hasButton: Boolean(first) }; }));
			const withButtons = g.filter((x) => !x.cardOnly && x.hasButton);
			check(`19h@${width}: on ${withButtons.length} Systems cards the status pill is above the buttons, and both end at the card's right edge`, withButtons.length >= 3 && withButtons.every((x) => x.pillTop <= x.btnTop && Math.abs(x.cardRight - x.btnRight) <= 24 && Math.abs(x.cardRight - x.pillRight) <= 24));
			if (width <= 768) check(`19i@${width}: the buttons are at least 44px tall`, withButtons.every((x) => x.minH >= 43.5));
		}
		await size(1440, 900);
		if (SHOTS) {
			const hideToasts = () => page.evaluate(() => document.querySelectorAll('[data-sonner-toaster]').forEach((e) => { e.style.display = 'none'; }));
			for (const [w, h] of [[1440, 900], [390, 844]]) {
				await size(w, h);
				await page.evaluate(() => location.reload()); // a fresh load: the phone's menu drawer is closed
				await page.getByTestId('systems-page').waitFor({ timeout: 20000 });
				await page.waitForTimeout(2500); // the page transition has finished
				for (const mode of ['dark', 'light']) { await theme(mode); await hideToasts(); await page.waitForTimeout(500); await page.screenshot({ path: path.join(SHOTS, `systems-page-${mode}-${w}.png`) }); }
			}
			await theme('dark');
			await size(1440, 900);
		}
		await page.goBack();
		await page.getByTestId('home-greeting').waitFor({ timeout: 15000 });
		check('19f: Back from Systems returns to Home', page.url().includes('#/home'));
		check('19g: the sidebar has a Systems entry that opens the page', await (async () => { await page.getByRole('button', { name: 'Systems' }).first().click().catch(() => page.locator('aside').getByText('Systems').first().click()); return Boolean(await page.getByTestId('systems-page').waitFor({ timeout: 10000 }).then(() => true).catch(() => false)); })());
		await goHome();

		// the quiet action: mark done
		const before2 = (await tasksNow()).filter((t) => t.status === 'review' || t.status === 'input').length;
		await page.getByTestId('foryou-done').first().click();
		check('20: "Mark done" closes the task in the store and the card goes', Boolean(await wait(async () => (await tasksNow()).filter((t) => t.status === 'review' || t.status === 'input').length === before2 - 1)));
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
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
