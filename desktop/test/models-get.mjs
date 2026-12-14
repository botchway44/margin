// "Get another model" in the REAL Electron app, off-screen, against a THROWAWAY chat store (:18921) with a temp data folder, a FAKE Hugging Face of tiny files (never a real
// download, never a real model) and a test catalog with the real ids. docs/plans/change-model.md S5.
// The live store (:8124), llama-server (:8123), ~/.margin and ~/Library/Application Support/Margin* are never touched: temp profile, temp data folder, a page server on :18922.
//
// The model that "runs" is a small fake file named in server.env (the owner's setup in miniature). At 1440, 1024, 768 and 390 the spec opens the chooser from Models (a child
// window), checks it (no horizontal overflow, 44px targets on touch widths, one short line per choice, the Tight words, no "use a file"), and then each width proves one more
// part of the download story. Everything is read from STATE: the files on disk, server.env byte for byte, models.json, GET /api/models, GET /api/downloads/status and data-* attributes.
//   1440  medium (brings a drafter and a vision file): start, close the window while it downloads, pause and resume from Models, it lands installed and NOT in use; then small: the
//         "ready" screen, Not now, and Use this model (the chat window opens that model's own page)
//   1024  large: Cancel asks first, deletes the part, and leaves the running model's files and server.env alone
//   768   xl (Tight on this Mac, still downloadable): no connection -> a failure with Try again -> it carries on and lands
//   390   the summary model: Models says "Not set up", Get it downloads it (the chat stays open), and server.env gains only SUMMARY_FILE
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { inApp, setChildViewport, setViewport } from './helpers/window.mjs';
import { navKind as navKindOf, navOk } from './helpers/nav.mjs';
import { startFakeHF } from './support/fake-hf.mjs';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE_PORT = 18921;
const UI_PORT = 18922;
const STORE = `http://127.0.0.1:${STORE_PORT}`;
const UI = `http://127.0.0.1:${UI_PORT}`;
const GB = 1024 ** 3;
const MIB = 1 << 20;
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'models-get-')));
const data = path.join(tmp, 'data');
const models = path.join(data, 'models');
const serverEnv = path.join(data, 'server.env');
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'margin-models-get-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 30000) => { for (let t = 0; t < ms; t += 200) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const blob = (n) => Buffer.concat([Buffer.from('GGUF'), crypto.randomBytes(n - 4)]);

// ---- the fake world ----------------------------------------------------------------------------------------------------------------
const FILES = { 'small.gguf': blob(2 * MIB), 'medium.gguf': blob(5 * MIB), 'mtp-medium.gguf': blob(MIB), 'mmproj-medium.gguf': blob(MIB), 'large.gguf': blob(4 * MIB), 'xl.gguf': blob(3 * MIB), 'helper.gguf': blob(2 * MIB) };
const part = (name) => ({ name, bytes: FILES[name].length, sha256: sha(FILES[name]) });
const row = (id, label, role, tier, name, extra = {}) => ({ id, label, role, tier, repo: 't/r', license: 'Apache-2.0', context: 8192, files: [part(name)], ...extra });
const catalog = { entries: [
	row('small', 'Gemma 4 E4B', 'chat', 'small', 'small.gguf'),
	row('medium', 'Gemma 4 12B', 'chat', 'medium', 'medium.gguf', { drafter: part('mtp-medium.gguf'), vision: part('mmproj-medium.gguf') }),
	row('large', 'Gemma 4 26B A4B', 'chat', 'large', 'large.gguf'),
	row('xl', 'Qwen4 35B A3B', 'chat', 'xl', 'xl.gguf'),
	row('summary', 'Gemma 4 E4B (summary)', 'summary', 'summary', 'helper.gguf')
] };
fs.mkdirSync(models, { recursive: true });
fs.writeFileSync(path.join(tmp, 'catalog.json'), JSON.stringify(catalog));
const RUNNING = 'running-model.gguf';
fs.writeFileSync(path.join(models, RUNNING), blob(300));
const ENV0 = `MODEL_FILE=${RUNNING}\nCONTEXT=8192\n`;
fs.writeFileSync(serverEnv, ENV0);
// what run.sh writes just before it starts llama-server
fs.writeFileSync(path.join(data, 'active-model.json'), JSON.stringify({ model: path.join(models, RUNNING), modelSource: 'env', drafter: null, drafterSource: null, vision: null, visionSource: null }));
const hf = await startFakeHF({ files: FILES, pace: 25 });

// ---- the page server and the store ---------------------------------------------------------------------------------------------------
const dist = pageFor(STORE);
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
await new Promise((resolve) => ui.listen(UI_PORT, '127.0.0.1', resolve));
const storeLog = fs.openSync(path.join(tmp, 'store.out'), 'w');
const store = spawn('uv', ['run', '-q', 'python', '-c', 'from chatstore.server import main; main()', '--port', String(STORE_PORT), '--db', path.join(data, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--no-schedule', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', UI, '--allow-origin', UI], { cwd: storeDir, stdio: ['ignore', storeLog, storeLog], env: { ...process.env, MARGIN_DATA_DIR: data, MARGIN_RAM_BYTES: String(48 * GB), MARGIN_TEST: '1', MARGIN_CATALOG_FILE: path.join(tmp, 'catalog.json'), MARGIN_DOWNLOAD_BASE: hf.base } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false), 40000);

const api = async (p) => (await fetch(`${STORE}${p}`)).json();
const manifest = () => JSON.parse(fs.readFileSync(path.join(data, 'models.json'), 'utf8')).entries;
const envNow = () => fs.readFileSync(serverEnv, 'utf8');
const has = (name) => fs.existsSync(path.join(models, name));
const parts = () => fs.readdirSync(models).filter((n) => n.endsWith('.part'));
const sizeOf = (name) => fs.statSync(path.join(models, name)).size;
const waitFor = (fn, ms) => wait(async () => { try { return await fn(); } catch { return null; } }, ms);

const start0 = await api('/api/models');
check('store: the running model is listed as found and in use, and nothing else is installed', start0.installed.length === 1 && start0.active?.model === RUNNING && start0.active.id === start0.installed[0].id);
check('store: the catalog route says what medium brings (a drafter and a vision file) and that xl is Tight on this Mac, never Too big', await (async () => { const c = await api('/api/models/catalog'); const m = c.entries.find((e) => e.id === 'medium'); const x = c.entries.find((e) => e.id === 'xl'); return m.drafter?.name === 'mtp-medium.gguf' && m.vision?.name === 'mmproj-medium.gguf' && x.words === '' && c.summary.state === 'available'; })());

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const probe = { ramBytes: 48 * GB, freeDiskBytes: 500 * GB, arch: 'arm64', chip: 'Apple M5 Pro' };
const app = await electron.launch({ args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_TEST: '1', MARGIN_STALE_ANSWER: 'later', MARGIN_PROBE: JSON.stringify(probe) } });
let page;
try {
	page = await app.firstWindow();
	const size = async (width, height) => {
		await setViewport(app, page, width, height, 500);
		const inner = await page.evaluate(() => window.innerWidth);
		if (Math.abs(inner - width) > 2) throw new Error(`the window did not become ${width}px wide (innerWidth ${inner})`);
	};
	const overflowOf = (p) => p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
	const hash = () => page.evaluate(() => location.hash);
	const boxes = (locator) => locator.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
	const goHome = async () => { await page.evaluate(() => { location.hash = '#/home'; location.reload(); }); await page.waitForTimeout(2500); };
	const shot = async (p, name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) });
	const openModelsFromNav = async (width) => {
		if (width <= 430) {
			await page.getByTestId('home-systems-row').click();
			await page.getByTestId('change-model').waitFor({ timeout: 25000 });
			await page.getByTestId('change-model').click();
		} else {
			const row = () => page.locator('button, a').filter({ hasText: /^\s*Models\b/ });
			const shown = async () => (await row().filter({ visible: true }).count()) > 0;
			if (!(await shown())) {
				await page.getByRole('button', { name: 'Expand navigation' }).filter({ visible: true }).last().click({ timeout: 8000 });
				await wait(shown, 8000);
				await page.waitForTimeout(600);
			}
			await row().filter({ visible: true }).first().click({ timeout: 8000 });
		}
		await page.getByTestId('models-page').waitFor({ timeout: 20000 });
		await page.getByTestId('model-row').first().waitFor({ timeout: 20000 });
		await page.waitForTimeout(300);
	};
	const chooserPage = () => app.windows().find((w) => /firstrun\/firstrun\.html/.test(w.url())) ?? null;
	/** The chooser window, sized like the viewport under test (its own window: a modal child of the chat window). */
	const openChooser = async (width) => {
		await page.getByTestId('models-get').click();
		const c = await wait(async () => chooserPage(), 20000);
		if (!c) throw new Error('the chooser window did not open');
		await setChildViewport(app, 'firstrun', width, 800);
		await c.waitForTimeout(500);
		await c.locator('body[data-screen]').waitFor({ timeout: 20000 });
		return c;
	};
	// Playwright's keys skip the app's own before-input-event hook, so send the same event the hook receives
	const escape = () => inApp(app, "const c = others.find((x) => x.webContents.getURL().includes('firstrun')); c.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'Escape' });");
	const screenOf = (c) => c.getAttribute('body', 'data-screen');
	const untilScreen = (c, names, ms = 40000) => wait(async () => (names.includes(await screenOf(c).catch(() => '')) ? true : null), ms);
	const chooserGone = () => wait(async () => (chooserPage() ? null : true), 15000);
	const download = (id) => page.locator(`[data-testid=download-row][data-download=${id}]`);
	const statusOf = () => api('/api/downloads/status');

	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	let installedBefore = 1;

	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		await goHome();
		const nav = await navKindOf(page);
		check(`nav@${width}: the right nav is there (sidebar ${nav.sidebar}, menu key ${nav.menu})`, navOk(nav, width));
		await openModelsFromNav(width);
		let o = await overflowOf(page);
		check(`models@${width}: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
		check(`models@${width}: "Get another model" is there, and the summary row says "Not set up" (read from data-summary)`, (await page.getByTestId('models-get').count()) === 1 && (await page.getByTestId('summary-row').getAttribute('data-summary')) === 'not-set-up');
		if (width <= 768) {
			const t = await boxes(page.getByTestId('models-get'));
			check(`models@${width}: the Get another model button is at least 44px tall (${t[0][1]}px)`, t[0][1] >= 44);
		}
		if (width === 1440 || width === 390) await shot(page, `models-${width}`);

		// ---- the chooser, in its own window over the chat -----------------------------------------------------------------------------
		const chooser = await openChooser(width);
		const windows = await inApp(app, 'return { total: all.length, parent: others.every((x) => x.getParentWindow() === main), modal: others.every((x) => x.isModal()) };');
		check(`chooser@${width}: it is a modal child window of the chat window (the chat page stays open under it)`, windows.total === 2 && windows.parent && windows.modal && (await hash()) === '#/models');
		check(`chooser@${width}: it opens on the suggestion for this Mac (48 GB: the 26B model), with NO summary helper and a Download button`, (await screenOf(chooser)) === 'suggest' && (await chooser.getByTestId('firstrun-card').innerText()).includes('Gemma 4 26B A4B') && !(await chooser.getByTestId('firstrun-lines').innerText()).includes('helper that writes') && (await chooser.getByTestId('btn-start').count()) === 1);
		o = await overflowOf(chooser);
		check(`chooser@${width}: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
		await chooser.getByTestId('btn-chooseAnother').click();
		await untilScreen(chooser, ['choose']);
		const rowIds = await chooser.locator('[data-testid^=row-]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
		check(`chooser@${width}: the list has no "use a file I already have" (that would name a file in server.env)`, rowIds.length >= 4 && !rowIds.includes('row-pickFile'));
		const xl = chooser.getByTestId('row-xl');
		check(`chooser@${width}: Qwen4 35B A3B is Tight on 48 GB: still choosable, and its one line says "Tight: replies may be slow"`, (await xl.getAttribute('aria-disabled')) === null && (await xl.innerText()).includes('Tight: replies may be slow'));
		const lines = await chooser.locator('[data-testid^=row-] .row-line').evaluateAll((els) => els.map((e) => e.textContent.length));
		check(`chooser@${width}: every choice is a label and ONE short line (longest ${Math.max(...lines)} characters, no lists)`, lines.length >= 4 && Math.max(...lines) < 90 && (await chooser.locator('[data-testid^=row-] ul, [data-testid^=row-] li').count()) === 0);
		o = await overflowOf(chooser);
		check(`chooser list@${width}: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
		if (width <= 768) {
			const t = await boxes(chooser.locator('[data-testid^=row-], [data-testid^=btn-]'));
			check(`chooser list@${width}: every row and button is at least 44px tall (smallest ${Math.min(...t.map((x) => x[1]))}px)`, t.length >= 5 && t.every((x) => x[1] >= 44));
		}
		if (width === 1440 || width === 390) await shot(chooser, `chooser-list-${width}`);
		const pick = { 1440: 'medium', 1024: 'large', 768: 'xl', 390: 'small' }[width];
		await chooser.getByTestId(`row-${pick}`).click();
		await untilScreen(chooser, ['suggest']);
		check(`chooser@${width}: picking ${pick} leads to its own screen with one Download button, and no model start is offered`, (await chooser.getByTestId('btn-start').count()) === 1 && (await chooser.getByTestId('btn-useModel').count()) === 0);
		if (width === 1440) check('chooser@1440: the picked model says what it brings (a drafter and picture reading) before anything is downloaded', /drafter/.test(await chooser.getByTestId('firstrun-lines').innerText()) && /picture/.test(await chooser.getByTestId('firstrun-lines').innerText()));
		if (width === 768) check('chooser@768: the Tight model\'s card carries the Tight words', (await chooser.getByTestId('firstrun-card').innerText()).includes('Tight: replies may be slow'));

		// ---------------------------------------------------------------- 1440: medium, closed mid-download, pause and resume from Models
		if (width === 1440) {
			await chooser.getByTestId('btn-start').click();
			await untilScreen(chooser, ['progress']);
			const st = await statusOf();
			check('1440: the store has the download as use:false, 7 MiB (the model and its two extras are one download)', st.use === false && st.id === 'medium' && st.totalBytes === 7 * MIB);
			check('1440: no model was started and server.env is untouched while it downloads', envNow() === ENV0);
			await shot(chooser, 'chooser-progress-1440');
			await escape();
			check('1440: Escape closes the chooser and the chat page is still there', await chooserGone() && (await hash()) === '#/models');
			await download('medium').waitFor({ timeout: 20000 });
			check('1440: the download is visible on Models without leaving it (a row, a bar, Pause and Cancel), still downloading', (await download('medium').getAttribute('data-state')) === 'downloading' && (await page.getByTestId('download-bar').count()) === 1 && (await page.getByTestId('download-pause').count()) === 1 && (await page.getByTestId('download-cancel').count()) === 1);
			await shot(page, 'models-downloading-1440');
			await page.getByTestId('download-pause').click();
			await download('medium').locator('[data-testid=download-resume]').waitFor({ timeout: 15000 });
			const paused = await statusOf();
			check('1440: Pause from Models: the store says paused, the part file is kept, and nothing is installed', paused.state === 'paused' && parts().length >= 1 && !manifest().some((e) => e.id === 'medium'));
			await page.getByTestId('download-resume').click();
			await waitFor(async () => (await statusOf()).state === 'done', 40000);
			await page.locator('[data-model=medium]').waitFor({ timeout: 30000 });
			const entry = manifest().find((e) => e.id === 'medium');
			check('1440: it finished: installed and verified in models.json, with its drafter and vision file checked (their sha256 recorded)', entry && entry.verified === true && entry.drafter?.sha256 === sha(FILES['mtp-medium.gguf']) && entry.vision?.sha256 === sha(FILES['mmproj-medium.gguf']));
			check('1440: all three files are on disk whole and no part file is left', sizeOf('medium.gguf') === 5 * MIB && sizeOf('mtp-medium.gguf') === MIB && sizeOf('mmproj-medium.gguf') === MIB && parts().length === 0 && sha(fs.readFileSync(path.join(models, 'medium.gguf'))) === sha(FILES['medium.gguf']));
			const after = await api('/api/models');
			check('1440: it is installed but NOT in use: the running model is still the one running, and server.env is byte for byte what it was', after.active.model === RUNNING && envNow() === ENV0 && after.installed.find((m) => m.id === 'medium') && (await page.locator('[data-model=medium]').getAttribute('data-in-use')) === 'false' && (await page.locator('[data-testid=download-row]').count()) === 0);
			installedBefore += 1;

			// the chooser again: the old finished choice is forgotten, then small finishes while the window is open: the "ready" screen
			const again = await openChooser(1440);
			check('1440: opened again, the chooser starts from the suggestion (the finished download is not shown again)', (await screenOf(again)) === 'suggest');
			await again.getByTestId('btn-chooseAnother').click();
			await untilScreen(again, ['choose']);
			await again.getByTestId('row-small').click();
			await untilScreen(again, ['suggest']);
			await again.getByTestId('btn-start').click();
			await untilScreen(again, ['change-ready']);
			check('1440: when it finishes inside the chooser: "Gemma 4 E4B is ready" with Use this model and Not now, and the running model is still untouched', (await again.getByTestId('firstrun-title').innerText()) === 'Gemma 4 E4B is ready' && (await again.getByTestId('btn-useModel').count()) === 1 && (await again.getByTestId('btn-notNow').count()) === 1 && envNow() === ENV0 && (await api('/api/models')).active.model === RUNNING);
			await shot(again, 'chooser-ready-1440');
			await again.getByTestId('btn-notNow').click();
			check('1440: Not now closes the window and leaves the chat as it was', await chooserGone() && (await hash()) === '#/models');
			await page.locator('[data-model=small]').waitFor({ timeout: 20000 });
			installedBefore += 1;
			const third = await openChooser(1440);
			await third.getByTestId('btn-chooseAnother').click();
			await untilScreen(third, ['choose']);
			check('1440: a model that is already installed cannot be started again: the store refuses it in words', await (async () => { const r = await page.evaluate(async ([store]) => { const t = (await (await fetch(`${store}/api/ui-token`)).json()).token; const x = await fetch(`${store}/api/downloads/start`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': t }, body: JSON.stringify({ id: 'small', use: false }) }); return { status: x.status, body: await x.json() }; }, [STORE]); return r.status === 400 && /already on this Mac/.test(r.body.error); })());
			await escape();
			await chooserGone();
		}

		// ---------------------------------------------------------------- 1024: large, Cancel asks first and cleans up
		if (width === 1024) {
			hf.set({ pace: 150 }); // slow enough to still be running when Cancel is answered
			await chooser.getByTestId('btn-start').click();
			await untilScreen(chooser, ['progress']);
			await chooser.getByTestId('btn-cancel').click(); // the chooser's own Cancel asks first
			await chooser.getByTestId('btn-delete').waitFor({ timeout: 10000 });
			check('1024: Cancel asks "Stop and delete ..." first and nothing is deleted yet', (await chooser.getByTestId('firstrun-title').innerText()).startsWith('Stop and delete') && (await statusOf()).state === 'downloading');
			await chooser.getByTestId('btn-keep').click();
			await escape();
			await chooserGone();
			await download('large').waitFor({ timeout: 20000 });
			await page.getByTestId('download-cancel').click();
			const dialog = page.getByRole('alertdialog');
			await dialog.waitFor({ timeout: 5000 });
			await page.waitForTimeout(500);
			check('1024: Cancel on Models asks first and says what it deletes; the download is still running', /deletes the/.test(await dialog.innerText()) && (await download('large').getAttribute('data-state')) === 'downloading');
			await dialog.getByRole('button', { name: 'Delete' }).click();
			await waitFor(async () => (await statusOf()).state === 'cancelled', 20000);
			await download('large').waitFor({ state: 'detached', timeout: 15000 });
			hf.set({ pace: 25 });
			check('1024: cancelled: no part file, no large.gguf, nothing installed, the running model and server.env are untouched', parts().length === 0 && !has('large.gguf') && !manifest().some((e) => e.id === 'large') && envNow() === ENV0 && has(RUNNING));
		}

		// ---------------------------------------------------------------- 768: xl (Tight), no connection, Try again
		if (width === 768) {
			hf.set({ offline: true });
			await chooser.getByTestId('btn-start').click();
			await untilScreen(chooser, ['failed']);
			check('768: with no connection the chooser says so, and does not offer "use a file"', (await chooser.getByTestId('firstrun-title').innerText()) === 'No internet connection' && (await chooser.getByTestId('btn-pickFile').count()) === 0 && (await chooser.getByTestId('btn-start').count()) === 1);
			await escape();
			await chooserGone();
			await download('xl').waitFor({ timeout: 20000 });
			check('768: Models shows the failure in the store\'s own words, with Try again, and no bar', (await download('xl').getAttribute('data-state')) === 'failed' && (await page.getByTestId('download-retry').count()) === 1 && (await page.getByTestId('download-bar').count()) === 0 && /internet/i.test(await page.getByTestId('download-line').innerText()));
			const t = await boxes(page.getByTestId('download-retry'));
			check(`768: Try again is at least 44px tall (${t[0][1]}px)`, t[0][1] >= 44);
			hf.set({ offline: false });
			await page.getByTestId('download-retry').click();
			await waitFor(async () => (await statusOf()).state === 'done', 40000);
			await page.locator('[data-model=xl]').waitFor({ timeout: 30000 });
			check('768: Try again carried on and it landed: installed, verified, NOT in use, server.env untouched', manifest().find((e) => e.id === 'xl')?.verified === true && (await page.locator('[data-model=xl]').getAttribute('data-in-use')) === 'false' && envNow() === ENV0);
			installedBefore += 1;
		}

		// ---------------------------------------------------------------- 390: the summary model from Models
		if (width === 390) {
			await escape();
			await chooserGone();
			await page.getByTestId('summary-row').click();
			await page.getByTestId('summary-model').waitFor({ timeout: 20000 });
			await page.getByTestId('summary-get').waitFor({ timeout: 20000 });
			check('390: the summary model has its own page: "Not set up yet." and one button, Get it', (await hash()) === '#/models/summary' && (await page.getByTestId('summary-state').getAttribute('data-state')) === 'available' && (await page.getByTestId('summary-get').count()) === 1);
			const t = await boxes(page.getByTestId('summary-get'));
			check(`390: Get it is at least 44px tall (${t[0][1]}px)`, t[0][1] >= 44);
			o = await overflowOf(page);
			check(`summary@390: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
			await shot(page, 'summary-390');
			await page.getByTestId('summary-get').click();
			await download('summary').waitFor({ timeout: 20000 });
			check('390: Get it downloads it in the background: a row with its bar on the same page', (await page.getByTestId('download-bar').count()) === 1 && (await statusOf()).summary?.state !== undefined);
			await waitFor(async () => (await statusOf()).summary?.state === 'done', 40000);
			await page.locator('[data-testid=summary-state][data-state=installed]').waitFor({ timeout: 20000 });
			check('390: it is set up: the file is in models-summary, server.env gained ONLY SUMMARY_FILE, and the chat model is untouched', fs.existsSync(path.join(data, 'models-summary', 'helper.gguf')) && envNow() === `${ENV0}SUMMARY_FILE=helper.gguf\n` && (await api('/api/models')).active.model === RUNNING);
			await page.goBack();
			await page.getByTestId('models-page').waitFor({ timeout: 20000 });
			check('390: back on Models, the summary row says "Set up" (read from data-summary)', (await page.getByTestId('summary-row').getAttribute('data-summary')) === 'set-up');
		}

		// ---------------------------------------------------------------- 390: "Use this model" from the ready screen asks S4's one question at once
		if (width === 390) {
			const last = await openChooser(390);
			await last.getByTestId('btn-chooseAnother').click();
			await untilScreen(last, ['choose']);
			await last.getByTestId('row-large').click();
			await untilScreen(last, ['suggest']);
			await last.getByTestId('btn-start').click();
			await untilScreen(last, ['change-ready']);
			await last.getByTestId('btn-useModel').click();
			check('390: Use this model closes the chooser and opens that model\'s own page in the chat window with ?use=1', await chooserGone() && !!(await wait(async () => ((await hash().catch(() => '')) === '#/models/large?use=1' ? true : null), 30000)));
			const dialog = page.getByRole('alertdialog');
			await dialog.waitFor({ timeout: 15000 });
			check('390: S4\'s own question is asked at once: "Use Gemma 4 26B A4B?" with Switch and Cancel, nothing has changed yet', (await dialog.innerText()).includes('Use Gemma 4 26B A4B?') && (await dialog.getByRole('button', { name: 'Switch' }).count()) === 1 && envNow().startsWith(ENV0) && (await api('/api/models')).active.model === RUNNING);
			await shot(page, 'use-asked-390');
			await dialog.getByRole('button', { name: 'Cancel' }).click();
			await dialog.waitFor({ state: 'detached', timeout: 5000 });
			check('390: Cancel leaves everything as it was: the page stays, the running model is still the one running', (await page.getByTestId('model-use-button').count()) === 1 && (await api('/api/models')).active.model === RUNNING && !fs.existsSync(path.join(data, 'switch.json')));
			// the same disabled reasons: the model in use is never asked about
			await page.evaluate(() => { location.hash = '#/models/running-model?use=1'; });
			await page.getByTestId('model-use-blocked').waitFor({ timeout: 15000 });
			await page.waitForTimeout(800);
			check('390: for the model in use, ?use=1 asks nothing and the page says why', (await page.getByRole('alertdialog').count()) === 0 && (await page.getByTestId('model-use-button').isDisabled()));
			installedBefore += 1;
			await page.evaluate(() => { location.hash = '#/models'; });
			await page.getByTestId('models-page').waitFor({ timeout: 20000 });
		}

		// ---------------------------------------------------------------- 390: Configure's choice buttons (the drafter control among them) are tap targets
		if (width === 390) {
			await page.evaluate(() => { location.hash = '#/systems'; location.reload(); });
			await page.getByTestId('systems-page').waitFor({ timeout: 20000 });
			await page.getByRole('button', { name: 'Configure' }).waitFor({ timeout: 20000 });
			await page.getByRole('button', { name: 'Configure' }).click({ timeout: 8000 }).catch(async (e) => { await shot(page, 'configure-missing'); console.log('  configure click:', e.message.split('\n').slice(0, 6).join(' | ')); throw e; });
			await page.getByTestId('model-config').waitFor({ timeout: 15000 });
			await page.waitForTimeout(600);
			const pressed = await boxes(page.getByTestId('model-config').locator('button[aria-pressed]'));
			check(`390: every choice button in Configure (the drafter control included) is at least 44px tall (${pressed.length} measured, smallest ${Math.min(...pressed.map((x) => x[1]))}px)`, pressed.length >= 2 && pressed.every((x) => x[1] >= 44));
			o = await overflowOf(page);
			check(`configure@390: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
			await page.keyboard.press('Escape');
			await page.getByTestId('model-config').waitFor({ state: 'detached', timeout: 5000 });
			await goHome();
			await openModelsFromNav(390);
		}

		// every width: what the page lists is what the store lists
		await page.getByTestId('model-row').first().waitFor({ timeout: 20000 });
		await page.waitForTimeout(500);
		const listed = await page.locator('[data-testid=model-row]').count();
		check(`models@${width}: the list matches the store (${listed} rows, ${(await api('/api/models')).installed.length} installed)`, listed === (await api('/api/models')).installed.length);
		o = await overflowOf(page);
		check(`models@${width}: still no horizontal overflow at the end (${o.scroll}/${o.client})`, o.scroll <= o.client);
	}

	check('the log of the downloads holds no path', await (async () => { const f = path.join(tmp, 'logs'); const text = fs.existsSync(f) ? fs.readdirSync(f).map((n) => fs.readFileSync(path.join(f, n), 'utf8')).join('') : ''; return text.length > 0 && !text.includes(tmp) && !/\.gguf/.test(text); })());
	check(`state at the end: ${installedBefore} models installed, the running model never changed`, (await api('/api/models')).installed.length === installedBefore && (await api('/api/models')).active.model === RUNNING);
} catch (e) {
	console.log('FAIL', e.message.split('\n')[0]);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	try { for (const pid of execFileSync('lsof', ['-nP', '-t', `-iTCP:${STORE_PORT}`, '-sTCP:LISTEN']).toString().split('\n').filter(Boolean).map(Number)) process.kill(pid, 'SIGTERM'); } catch { /* none */ }
	try { store.kill('SIGTERM'); } catch { /* gone */ }
	ui.close();
	await hf.close();
	await new Promise((r) => setTimeout(r, 1500));
	fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
	fs.rmSync(profile, { recursive: true, force: true });
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
