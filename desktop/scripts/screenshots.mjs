// Makes the README screenshots (docs/images/*.png) from INVENTED demo content only, in the real Electron app.
//   node desktop/scripts/screenshots.mjs [outDir]          (Node 24; needs `npm ci` in desktop/, ui/apps/chat/ and `uv sync` in store/)
// Nothing of the person's machine is used: a temp HOME for the store, a temp Electron profile with --use-mock-keychain,
// an in-memory Keychain holding an invented Google client and the account demo@example.com (screenshots-store.py),
// the store on :8151 and the page server on :8152. The live store (:8124), llama-server (:8123) and the real
// ~/.llama-ui-lab are never read. No model runs: the chats are written finished, with canned answers.
// The UI is built here with the throwaway store baked in (VITE_STORE_URL), the way test/scheduled-page.mjs does it.
import { _electron as electron } from 'playwright-core';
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
fs.mkdirSync(out, { recursive: true });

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
const work = path.join(home, '.llama-ui-lab/sandbox/work');
fs.mkdirSync(work, { recursive: true });
const demoFiles = {
	'lisbon-itinerary.md': '# Lisbon, 4 days\n\n- Day 1: Alfama walk, tram 28, sunset at Miradouro\n- Day 2: Belem tower and pasteis\n- Day 3: Sintra day trip\n- Day 4: LX Factory, flight home\n',
	'trip-budget.csv': 'item,cost\nFlights,420\nHotel (3 nights),360\nFood,180\nTransport,60\n',
	'parse_dates.py': 'from datetime import datetime\n\n\ndef parse(text: str) -> datetime:\n    return datetime.strptime(text, "%Y-%m-%d")\n\n\nprint(parse("2026-12-01"))\n',
	'packing-list.md': '# Packing list\n\n- [x] Passport\n- [x] Charger\n- [ ] Light jacket\n- [ ] Walking shoes\n',
	'sales-q3.json': '{"region": "north", "units": 1280, "growth": 0.12}\n',
};
for (const [name, text] of Object.entries(demoFiles)) fs.writeFileSync(path.join(work, name), text);

const python = path.join(root, 'store/.venv/bin/python');
const store = spawn(python, [path.join(dir, 'scripts/screenshots-store.py'), home, '--port', '8151', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'),
	'--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'),
	'--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--memory-dir', path.join(tmp, 'memory'), '--summarizer-file', path.join(tmp, 'summarizer.json'),
	'--workspace-file', path.join(tmp, 'workspace.json'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8153', '--allow-origin', UI], { cwd: path.join(root, 'store'), stdio: 'ignore' });
let app;
const cleanup = async () => { await app?.close().catch(() => {}); store.kill(); ui.close(); await new Promise((r) => setTimeout(r, 800)); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the temp folder is cleaned by the OS later */ } };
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
	await chat('Trip planning', 40, [{ user: 'Plan 4 days in Lisbon on a modest budget.', answer: 'Here is a relaxed plan: Alfama and tram 28 on day one, Belem on day two, Sintra on day three and LX Factory on the last day.' }]);
	await chat('Summarize meeting notes', 95, [{ user: 'Summarize these notes in three bullets.', answer: '- Launch moved to the 14th\n- Design review on Friday\n- Two open questions on pricing' }]);
	await chat('Recipe ideas for the week', 180, [{ user: 'Give me five quick dinners with rice.', answer: 'Fried rice, burrito bowls, a rice and bean skillet, congee and stuffed peppers.' }]);
	await chat('Regex for phone numbers', 1500, [{ user: 'A regex for US phone numbers?', answer: 'Try `^\\(?\\d{3}\\)?[ -]?\\d{3}[ -]?\\d{4}$`.' }]);
	await chat('Birthday message draft', 2900, [{ user: 'Write a warm birthday message for a colleague.', answer: 'Happy birthday! Thank you for being such a generous teammate. Enjoy your day.' }]);

	// ---- demo tasks and a demo scheduled job with two kept runs
	await post('/api/tasks/create', { title: 'Book Lisbon flights', details: 'Compare two fares before Friday.', who: 'person' });
	await post('/api/tasks/create', { title: 'Draft the Q3 sales summary', details: 'Use sales-q3.json.', who: 'assistant' });
	const job = (await post('/api/schedule/create', { name: 'Morning inbox summary', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8 * * *', report: 'always', googleAccounts: ['demo@example.com'] })).job;
	const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
	fs.mkdirSync(runsDir, { recursive: true });
	const now = Math.floor(Date.now() / 1000);
	const record = (started, trigger, answer, steps) => fs.writeFileSync(path.join(runsDir, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 12, status: 'ok', trigger, answer, error: '', steps }));
	record(now - 86400 - 3600, 'schedule', 'Nothing needs a reply today. Two newsletters and a shipping notice.', [{ tool: 'gmail_search', ok: true }]);
	record(now - 3600, 'schedule', 'Two mails need a reply today:\n\n- **Dentist:** confirm Thursday at 10:00\n- **Maple Street Gym:** the membership renewal question', [{ tool: 'gmail_search', ok: true }, { tool: 'gmail_read', ok: true }]);

	const profile = path.join(tmp, 'profile');
	app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, HOME: home, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', 1440, 900);
	const go = async (hash, theme = 'dark') => {
		await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
		await page.evaluate(([h, t]) => { localStorage.setItem('mode-watcher-mode', t); localStorage.setItem('LlamaUi.config', JSON.stringify({ ...JSON.parse(localStorage.getItem('LlamaUi.config') || '{}'), theme: t })); location.hash = h; location.reload(); }, [hash, theme]);
		await page.waitForTimeout(6000);
		await page.evaluate(() => { for (const e of document.querySelectorAll('*')) if (e.scrollTop > 0) e.scrollTop = 0; });
		await page.waitForTimeout(400);
	};
	const noError = async (name) => {
		const text = await page.locator('body').innerText();
		if (/something went wrong|failed to|error:|unable to connect|not reachable/i.test(text.replace(/ValueError[^\n]*/g, '').replace(/Explain this error/g, ''))) console.log('WARN: an error-like text is on', name);
	};
	const shot = async (name) => { await noError(name); await page.screenshot({ path: path.join(out, name + '.png') }); console.log('saved', name); };

	await go('#/home');
	await shot('home');
	await go(`#/chat/${errorChat}`);
	await shot('chat');

	// the side-panel browser on a harmless public page
	await go('#/home');
	if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click();
	const panel = page.getByTestId('side-panel');
	await panel.getByRole('tab', { name: 'Browser' }).click();
	await page.waitForTimeout(800);
	await panel.getByTestId('live-address').fill('example.com');
	await page.keyboard.press('Enter');
	await wait(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.contentView.children.some((v) => /example\.com/.test(v.webContents.getURL())))), 30000);
	await page.waitForTimeout(2500);
	// a docked page is a separate view the page screenshot cannot see: lay its picture over the panel's browser area
	const area = await panel.getByTestId('live-area').boundingBox();
	const dataUrl = await app.evaluate(async ({ BrowserWindow }) => {
		for (const w of BrowserWindow.getAllWindows()) for (const v of w.contentView.children) if (/example\.com/.test(v.webContents.getURL())) return (await v.webContents.capturePage()).toDataURL();
		return null;
	});
	if (!dataUrl) throw new Error('no docked page to capture');
	await page.evaluate(([src, a]) => { const img = document.createElement('img'); img.src = src; Object.assign(img.style, { position: 'fixed', left: a.x + 'px', top: a.y + 'px', width: a.width + 'px', height: a.height + 'px', zIndex: 99999, objectFit: 'fill' }); document.body.append(img); return img.decode(); }, [dataUrl, area]);
	await shot('side-panel-browser');

	// Settings > Connectors with the invented account
	await go('#/settings');
	await page.getByText('Connectors', { exact: true }).first().click();
	await page.getByTestId('connectors-tab').waitFor({ timeout: 15000 });
	await page.getByTestId('google-client-row').waitFor({ timeout: 15000 });
	await page.waitForTimeout(1500);
	await shot('connectors');

	// Scheduled tasks list, the job, and a run opened as a chat with the Runs rail
	await go('#/scheduled');
	await page.getByTestId('scheduled-card').first().waitFor({ timeout: 20000 });
	await go(`#/scheduled/${job.id}`);
	await page.getByTestId('history-run').first().waitFor({ timeout: 20000 });
	await shot('scheduled-job');
	await page.getByTestId('history-run').first().click();
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	await page.getByTestId('runs-rail').waitFor({ timeout: 10000 });
	await page.waitForTimeout(1500);
	await shot('scheduled-run');
} finally {
	await cleanup();
}
process.exit(0);
