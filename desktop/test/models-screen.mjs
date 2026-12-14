// The Models screen (/models, /models/<id>) in the REAL Electron app, off-screen, against a THROWAWAY chat store (:18911) with a temp data folder that holds
// FAKE model files (a few bytes each, never a real model and never a download) and a models.json shaped like the real one (the owner's Qwen4 found on the Mac with
// its drafter, a two-part Gemma with a vision file, a file the person chose, and two more downloaded models to delete). docs/plans/change-model.md S3.
// The live store (:8124), llama-server (:8123), ~/.margin and ~/Library/Application Support/Margin* are never touched: temp profile, temp data folder, a page server
// on :18912 that serves a COPY of the built page with the store address rewritten (helpers/page.mjs).
//
// At 1440, 1024, 768 and 390: Models is in the sidebar (the menu key opens it below 1024), the list shows the installed models with ONE "In use", no horizontal
// overflow, tap targets of 44px at 768 and 390; a model that is not in use is deleted through the page (a confirm first), and the STATE is checked on disk
// (the files are gone, the link goes without touching the person's own file) and in models.json and GET /api/models; the model in use cannot be deleted (the
// button is off, the sentence says why, and the store refuses the same request with 409 and leaves every file).
// Everything is read from data-testid / data-* attributes and from the files themselves, not from page text alone.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { setViewport } from './helpers/window.mjs';
import { navKind as navKindOf, navOk } from './helpers/nav.mjs';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE_PORT = 18911;
const UI_PORT = 18912;
const STORE = `http://127.0.0.1:${STORE_PORT}`;
const UI = `http://127.0.0.1:${UI_PORT}`;
const GB = 1024 ** 3;
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'models-screen-')));
const data = path.join(tmp, 'data');
const models = path.join(data, 'models');
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'margin-models-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

// ---- the fake world: tiny files, a manifest shaped like the real one ---------------------------------------------------------------
const gguf = (file, size = 64) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(size, 120)])); return file; };
const QWEN = 'qwen4-35b-a3b.gguf';
const MTP = 'mtp-qwen4-35b-a3b.gguf';
const GEMMA = ['gemma-4-12b-00001-of-00002.gguf', 'gemma-4-12b-00002-of-00002.gguf'];
const VISION = 'mmproj-gemma-4-12b.gguf';
gguf(path.join(data, 'lmstudio', QWEN), 300);
gguf(path.join(data, 'lmstudio', MTP), 50);
fs.mkdirSync(models, { recursive: true });
fs.symlinkSync(path.join(data, 'lmstudio', QWEN), path.join(models, QWEN));
fs.symlinkSync(path.join(data, 'lmstudio', MTP), path.join(models, MTP));
for (const name of [...GEMMA, VISION, 'extra-768.gguf', 'extra-390.gguf']) gguf(path.join(models, name), 100);
gguf(path.join(data, 'mine', 'mine.gguf'), 70);
fs.symlinkSync(path.join(data, 'mine', 'mine.gguf'), path.join(models, 'mine.gguf'));
const entry = (id, label, source, files, bytes, extra = {}) => ({ id, label, source, files, bytes, verified: source === 'catalog', ...extra });
fs.writeFileSync(path.join(data, 'models.json'), JSON.stringify({ version: 1, entries: [
	entry('qwen4-35b-a3b', 'Qwen4 35B A3B', 'found', [QWEN], 32_900_000_000, { drafter: { name: MTP, bytes: 50, verified: false } }),
	entry('gemma-4-12b', 'Gemma 4 12B', 'catalog', GEMMA, 8_100_000_000, { vision: { name: VISION, bytes: 100, sha256: 'a'.repeat(64), verified: true } }),
	entry('mine', 'My own model', 'own', ['mine.gguf'], 2_500_000_000),
	entry('extra-768', 'Extra model A', 'catalog', ['extra-768.gguf'], 3_000_000_000),
	entry('extra-390', 'Extra model B', 'catalog', ['extra-390.gguf'], 4_000_000_000)
] }, null, 2));
// what run.sh writes just before it starts llama-server; nothing set MODEL_FILE, so Margin found Qwen4 by itself (the notice on Home says so)
fs.writeFileSync(path.join(data, 'active-model.json'), JSON.stringify({ model: path.join(models, QWEN), modelSource: 'search', drafter: path.join(models, MTP), drafterSource: 'search', vision: null, visionSource: null }));

// ---- the page server and the store -------------------------------------------------------------------------------------------------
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
const store = spawn('uv', ['run', '-q', 'python', '-c', 'from chatstore.server import main; main()', '--port', String(STORE_PORT), '--db', path.join(data, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--no-schedule', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', UI, '--allow-origin', UI], { cwd: storeDir, stdio: ['ignore', storeLog, storeLog], env: { ...process.env, MARGIN_DATA_DIR: data, MARGIN_RAM_BYTES: String(48 * GB), MARGIN_TEST: '1' } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false), 40000);

const api = async () => (await fetch(`${STORE}/api/models`)).json();
const onDisk = () => JSON.parse(fs.readFileSync(path.join(data, 'models.json'), 'utf8')).entries.map((e) => e.id);
const exists = (name) => { try { fs.lstatSync(path.join(models, name)); return true; } catch { return false; } };

const state0 = await api();
check('store: lists the five models, says Qwen4 is in use and that Margin found it (nobody chose it)', state0.installed.length === 5 && state0.active?.id === 'qwen4-35b-a3b' && state0.active.chosen === false);
check('store: Qwen4 (32.9 GB) is a tight fit on a 48 GiB Mac, Gemma a good one', Object.fromEntries(state0.installed.map((m) => [m.id, m.band]))['qwen4-35b-a3b'] === 'tight' && state0.installed.find((m) => m.id === 'gemma-4-12b').band === 'good');
check('store: no path leaves the store', !JSON.stringify(state0).includes(tmp));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
let page;
try {
	page = await app.firstWindow();
	const size = async (width, height) => {
		await setViewport(app, page, width, height, 500);
		const inner = await page.evaluate(() => window.innerWidth);
		if (Math.abs(inner - width) > 2) throw new Error(`the window did not become ${width}px wide (innerWidth ${inner})`);
	};
	const overflow = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
	const hash = () => page.evaluate(() => location.hash);
	const rows = () => page.locator('[data-testid=model-row]');
	const heights = (locator) => locator.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
	const goHome = async () => { await page.evaluate(() => { location.hash = '#/home'; location.reload(); }); await page.waitForTimeout(2500); };
	/** Models, reached the way a person reaches it: the sidebar row (the menu key opens the sidebar below 1024). */
	const openModelsFromNav = async (width) => {
		if (width <= 430) {
			// a phone's sidebar lists chats only (its destinations are reached from Home): Models is one tap from Systems ("Change model"), from the Home notice and from the chat form
			await page.getByTestId('home-systems-row').click(); // Home's Systems row, as a person taps it
			await page.getByTestId('change-model').waitFor({ timeout: 25000 });
			await page.getByTestId('change-model').click();
			await page.getByTestId('models-page').waitFor({ timeout: 20000 });
			await rows().first().waitFor({ timeout: 20000 });
			await page.waitForTimeout(300);
			return;
		}
		const row = () => page.locator('button, a').filter({ hasText: /^\s*Models\b/ });
		const shown = async () => (await row().filter({ visible: true }).count()) > 0;
		if (!(await shown())) {
			await page.getByRole('button', { name: 'Expand navigation' }).filter({ visible: true }).last().click({ timeout: 8000 });
			await wait(shown, 8000);
			await page.waitForTimeout(600);
		}
		const target = row().filter({ visible: true }).first();
		await target.click({ timeout: 8000 });
		await page.getByTestId('models-page').waitFor({ timeout: 20000 });
		await rows().first().waitFor({ timeout: 20000 });
		await page.waitForTimeout(300);
	};
	const shot = async (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await size(1440, 900);
	await goHome();

	// ---- Home: the notice for a model Margin picked by itself -------------------------------------------------------------------------
	await page.getByTestId('found-model-notice').waitFor({ timeout: 20000 });
	check('home: Margin says it is using Qwen4, found on this Mac, with one button (Models)', (await page.getByTestId('found-model-notice').innerText()).includes('Qwen4 35B A3B') && (await page.getByTestId('found-model-open').count()) === 1);
	await page.getByTestId('found-model-open').click();
	await page.getByTestId('models-page').waitFor({ timeout: 20000 });
	check('home: the notice button opens Models', (await hash()) === '#/models');
	await goHome();
	check('home: the notice is dismissed for good once clicked (kept in the store prefs, even after a reload)', (await page.getByTestId('found-model-notice').count()) === 0 && JSON.stringify((await (await fetch(`${STORE}/api/prefs`)).json()).items).includes('foundModelNoticeDismissed'));

	// ---- the list and the delete flow at the four widths -------------------------------------------------------------------------------
	const PLAN = { 1440: { id: 'gemma-4-12b', own: false }, 1024: { id: 'mine', own: true }, 768: { id: 'extra-768', own: false }, 390: { id: 'extra-390', own: false } };
	let expectedRows = 5;
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		await goHome();
		const nav = await navKindOf(page);
		check(`nav@${width}: the right nav is there (sidebar ${nav.sidebar}, menu key ${nav.menu})`, navOk(nav, width));
		await openModelsFromNav(width);
		check(`list@${width}: Models opens from the nav at #/models`, (await hash()) === '#/models');
		const o = await overflow();
		check(`list@${width}: no horizontal overflow (${o.scroll}/${o.client})`, o.scroll <= o.client);
		check(`list@${width}: one row per installed model, and the summary row is last`, (await rows().count()) === expectedRows && (await page.getByTestId('summary-row').count()) === 1);
		const inUse = await rows().evaluateAll((els) => els.filter((e) => e.getAttribute('data-in-use') === 'true').map((e) => e.getAttribute('data-model')));
		check(`list@${width}: exactly one model is In use, and it is Qwen4 (read from data-in-use), with its status dot`, inUse.length === 1 && inUse[0] === 'qwen4-35b-a3b' && (await page.locator('[data-model=qwen4-35b-a3b] [data-testid=status-dot]').count()) === 1);
		const line = await page.locator('[data-model=qwen4-35b-a3b]').innerText();
		check(`list@${width}: Qwen4's line says its size, that it is a tight fit and that it was found on this Mac`, /32\.9 GB/.test(line) && /Tight: replies may be slow/.test(line) && /Found on this Mac/.test(line));
		check(`list@${width}: nothing in the list offers Use this model (that comes with the switch)`, !(await page.getByTestId('models-page').innerText()).includes('Use this model'));
		if (width <= 768) {
			const targets = await heights(page.getByTestId('row-open'));
			check(`list@${width}: every row is at least 44px tall (${targets.length} measured, smallest ${Math.min(...targets.map((t) => t[1]))}px)`, targets.length === expectedRows + 0 && targets.every((t) => t[1] >= 44));
		}
		if (width === 1440 || width === 390) await shot(`list-${width}`);

		// the model in use: its page says why it cannot go, and the store refuses the same request
		await page.locator('[data-model=qwen4-35b-a3b] [data-testid=row-open]').click();
		await page.getByTestId('model-title').waitFor({ timeout: 20000 });
		check(`detail@${width}: the in-use model's page is #/models/qwen4-35b-a3b and says it is in use`, (await hash()) === '#/models/qwen4-35b-a3b' && (await page.getByTestId('model-in-use').count()) === 1);
		check(`detail@${width}: Delete is off for the model in use and the page says why in one sentence`, (await page.getByTestId('model-delete').isDisabled()) && (await page.getByTestId('model-delete-blocked').innerText()).includes('This is the model Margin is using. Switch to another one first.'));
		const refusal = await page.evaluate(async (store) => {
			const token = (await (await fetch(`${store}/api/ui-token`)).json()).token;
			const r = await fetch(`${store}/api/models/delete`, { body: JSON.stringify({ id: 'qwen4-35b-a3b' }), headers: { 'content-type': 'application/json', 'x-margin-ui': token }, method: 'POST' });

			return { status: r.status, body: await r.json() };
		}, STORE);
		check(`detail@${width}: the store itself refuses to delete the model in use (409 with the sentence) and every file is still there`, refusal.status === 409 && /Switch to another one first/.test(refusal.body.error) && exists(QWEN) && exists(MTP) && onDisk().includes('qwen4-35b-a3b'));
		const facts = await page.getByTestId('model-facts').innerText();
		check(`detail@${width}: the facts say the drafter is there (Faster replies)`, /Faster replies/.test(facts));
		const o2 = await overflow();
		check(`detail@${width}: no horizontal overflow (${o2.scroll}/${o2.client})`, o2.scroll <= o2.client);
		if (width === 390) await shot('detail-in-use-390');

		// a model that is not in use: delete it through the page, with a confirm first
		const { id, own } = PLAN[width];
		await page.getByTestId('model-breadcrumb').getByRole('link', { name: 'Models' }).click();
		await page.getByTestId('models-page').waitFor({ timeout: 20000 });
		await page.locator(`[data-model=${id}] [data-testid=row-open]`).click();
		await page.getByTestId('model-title').waitFor({ timeout: 20000 });
		check(`detail@${width}: ${id} has its own page and Delete is on`, (await hash()) === `#/models/${id}` && (await page.getByTestId('model-delete').isEnabled()) && (await page.getByTestId('model-in-use').count()) === 0);
		if (width <= 768) {
			const t = await heights(page.getByTestId('model-delete'));
			check(`detail@${width}: the Delete button is at least 44px tall (${t[0][1]}px)`, t[0][1] >= 44);
		}
		await page.getByTestId('model-delete').click();
		const dialog = page.getByRole('alertdialog');
		await dialog.waitFor({ timeout: 5000 });
		await page.waitForTimeout(500); // the dialog scales in; measure it at rest
		const said = await dialog.innerText();
		check(`delete@${width}: it asks first, says what it does (${own ? 'your file stays' : 'it frees disk space'}), and nothing is deleted yet`, (own ? /keeps your file where it is/.test(said) : /frees/.test(said)) && onDisk().includes(id));
		if (width <= 768) {
			const t = await heights(dialog.getByRole('button'));
			check(`delete@${width}: the dialog's buttons are at least 44px tall (smallest ${Math.min(...t.map((x) => x[1]))}px)`, t.length === 2 && t.every((x) => x[1] >= 44));
		}
		if (width === 1440 || width === 390) await shot(`confirm-${width}`);
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		await dialog.waitFor({ state: 'hidden', timeout: 5000 });
		check(`delete@${width}: Cancel leaves everything as it was`, onDisk().includes(id) && (await hash()) === `#/models/${id}`);
		await page.getByTestId('model-delete').click();
		await dialog.waitFor({ timeout: 5000 });
		await dialog.getByRole('button', { name: 'Delete' }).click();
		await page.getByTestId('models-note').waitFor({ timeout: 20000 });
		await rows().first().waitFor({ timeout: 20000 });
		expectedRows -= 1;
		const entryFiles = { 'gemma-4-12b': [...GEMMA, VISION], mine: ['mine.gguf'], 'extra-768': ['extra-768.gguf'], 'extra-390': ['extra-390.gguf'] }[id];
		check(`delete@${width}: ${id} is gone from models.json, from the store's list and from the page (state, not text)`, !onDisk().includes(id) && !(await api()).installed.some((m) => m.id === id) && (await rows().count()) === expectedRows && (await page.locator(`[data-model=${id}]`).count()) === 0 && (await hash()) === '#/models');
		check(`delete@${width}: ${own ? 'only the link went; the person\'s own file is untouched' : 'every file of it is gone from the models folder'}`, entryFiles.every((f) => !exists(f)) && (!own || fs.existsSync(path.join(data, 'mine', 'mine.gguf'))));
		const noteText = await page.getByTestId('models-note').innerText();
		check(`delete@${width}: the note says ${own ? 'your file stays where it is' : 'what was freed'}`, own ? /^Deleted .+\. Your file stays where it is\.$/.test(noteText) : /^Deleted .+\. Freed /.test(noteText));
		check(`delete@${width}: the model in use and the others are untouched`, exists(QWEN) && exists(MTP) && onDisk().includes('qwen4-35b-a3b'));
		const o3 = await overflow();
		check(`list after delete@${width}: no horizontal overflow (${o3.scroll}/${o3.client})`, o3.scroll <= o3.client);
	}

	// ---- Systems: Chat model gets Change model ---------------------------------------------------------------------------------------
	await size(1440, 900);
	await page.evaluate(() => { location.hash = '#/systems'; location.reload(); });
	await page.getByTestId('change-model').waitFor({ timeout: 25000 });
	await page.getByTestId('change-model').click();
	await page.getByTestId('models-page').waitFor({ timeout: 20000 });
	check('systems: the Chat model row has Change model and it opens Models', (await hash()) === '#/models');

	// ---- the shortcut (Shift+Cmd+M) opens Models too ---------------------------------------------------------------------------------
	await goHome();
	await page.keyboard.press('Meta+Shift+KeyM');
	await page.getByTestId('models-page').waitFor({ timeout: 10000 });
	check('shortcut: Shift+Cmd+M opens Models', (await hash()) === '#/models');

	// ---- the model button of the chat form -------------------------------------------------------------------------------------------
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	const button = page.getByTestId('models-selector');
	if (await button.first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false)) {
		await button.first().click();
		await page.getByTestId('models-page').waitFor({ timeout: 10000 });
		check('chat form: the model button opens Models (a real button, not a label)', (await hash()) === '#/models');
	} else {
		console.log('        (the chat form shows no model button without a running model: its click is covered by the unit and client tests)');
	}

	// ---- Back works -------------------------------------------------------------------------------------------------------------------
	await page.goBack();
	check('back: Back from Models leaves the page (history was pushed, not replaced)', (await hash()) !== '#/models');
} catch (e) {
	console.log('FAIL', e.message.split('\n')[0]);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	// the store runs under `uv run`: stop what listens on its port, by pid, never by process name
	try { for (const pid of execFileSync('lsof', ['-nP', '-t', `-iTCP:${STORE_PORT}`, '-sTCP:LISTEN']).toString().split('\n').filter(Boolean).map(Number)) process.kill(pid, 'SIGTERM'); } catch { /* none */ }
	try { store.kill('SIGTERM'); } catch { /* gone */ }
	ui.close();
	await new Promise((r) => setTimeout(r, 1500));
	fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
	fs.rmSync(profile, { recursive: true, force: true });
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
