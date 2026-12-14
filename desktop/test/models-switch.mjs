// Changing the chat model in the REAL Electron app, off screen (docs/plans/change-model.md 3.6, C-333 S4), against a THROWAWAY world: a real chat store (spare port, temp data
// folder holding FAKE model files and a models.json), and a FAKE llama-server (a script named llama-server, support/fake-llama) that serves a COPY of the built chat page and
// does what the name of its model file says. The app restarts it through its own control panel with a fake run.sh, exactly as it restarts the real one.
// Never touches :8123/:8124, ~/.margin or a real model: temp HOME, temp profile, spare ports, no download.
//
// At 1440, 1024, 768 and 390, and for each width twice:
//   success   the model is switched: the STATE is checked on disk (server.env points at the new model and its drafter, or has none; switch.json says done) and in what the fake
//             server was started with; Home says "Margin is now using ..." once, with no horizontal overflow, the right nav and 44px tap targets on touch widths; closing it
//             is remembered by the store.
//   rollback  a model this llama.cpp cannot load: Margin goes back to the model it had, server.env is as before, the old model answers again, and Home says in one sentence
//             what happened ("... did not start, so Margin went back to ...").
// And a page with only its page token cannot start a switch (403, nothing changed).
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { setViewport } from './helpers/window.mjs';
import { seedModels } from './support/switch-rig.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const SRC = path.resolve(dir, '../store/src');
const FAKE_BIN = path.resolve(import.meta.dirname, 'support/fake-llama');
const FAKE_RUN = path.resolve(import.meta.dirname, 'support/fake-run.sh');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'models-switch-')));
const data = path.join(tmp, 'data');
const logs = path.join(data, 'logs');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60000) => { for (let t = 0; t < ms; t += 200) { const v = await fn(); if (v) return v; await sleep(200); } return null; };
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const OLD = { id: 'old', label: 'Old model', file: 'old.gguf', source: 'found', verified: false, drafter: 'mtp-old.gguf' };
const ALPHA = { id: 'alpha', label: 'Alpha model', file: 'alpha.gguf', drafter: 'mtp-alpha.gguf' };
const BETA = { id: 'beta', label: 'Beta model', file: 'beta.gguf' };
const BAD = { id: 'bad', label: 'Bad model', file: 'bad-exit-arch.gguf' };
const MODELS = [OLD, ALPHA, BETA, BAD];
const byFile = (file) => MODELS.find((m) => m.file === file);

const [UI_PORT, STORE_PORT] = [await freePort(), await freePort()];
const UI = `http://127.0.0.1:${UI_PORT}`;
const STORE = `http://127.0.0.1:${STORE_PORT}`;
const dist = pageFor(STORE);

fs.mkdirSync(path.join(tmp, 'home'));
seedModels(data, MODELS);
Object.assign(process.env, { FAKE_DATA: data, FAKE_PORT: String(UI_PORT), FAKE_BIN, FAKE_LOGDIR: logs, FAKE_DIST: dist });

const storeLog = fs.openSync(path.join(tmp, 'store.out'), 'w');
const store = spawn('python3', ['-s', '-c', 'from chatstore.server import main; main()', '--port', String(STORE_PORT), '--db', path.join(data, 'chats.db'), '--allow-origin', UI, '--agent-url', UI, '--no-sandbox', '--no-schedule', '--traces-url', ''], { cwd: tmp, stdio: ['ignore', storeLog, storeLog], env: { ...process.env, HOME: path.join(tmp, 'home'), MARGIN_DATA_DIR: data, MARGIN_TEST: '1', PYTHONPATH: SRC, PYTHONDONTWRITEBYTECODE: '1', MARGIN_NO_NOTIFY: '1' } });
const model = spawn('bash', [FAKE_RUN], { detached: true, stdio: 'ignore', env: { ...process.env, ONLY: 'model' } }); // the model the app is using when it opens
const starts = () => (fs.existsSync(path.join(data, 'starts.jsonl')) ? fs.readFileSync(path.join(data, 'starts.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const record = () => (fs.existsSync(path.join(data, 'switch.json')) ? JSON.parse(fs.readFileSync(path.join(data, 'switch.json'), 'utf8')) : null);
const env = () => fs.readFileSync(path.join(data, 'server.env'), 'utf8');
const envKey = (key) => (env().split('\n').find((l) => l.startsWith(`${key}=`)) ?? '').slice(key.length + 1);
const health = async () => { try { return (await fetch(`${UI}/health`)).status; } catch { return 0; } };
const api = async () => (await fetch(`${STORE}/api/models`)).json();

let app;
let failed = false;

try {
	check('the store came up', Boolean(await until(async () => fetch(`${STORE}/health`).then((r) => r.ok).catch(() => false), 40000)));
	check('the old model (a fake llama-server) is answering and serving the page', Boolean(await until(async () => (await health()) === 200, 30000)));
	check('what runs first is the old model with its drafter', starts().at(-1)?.model === 'old.gguf' && starts().at(-1)?.drafter === 'mtp-old.gguf');

	app = await electron.launch({
		args: [dir],
		env: { ...process.env, HOME: path.join(tmp, 'home'), LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, LLAMA_RUN_SH: FAKE_RUN, MARGIN_DATA_DIR: data, MARGIN_STALE_ANSWER: 'later', MARGIN_TEST: '1', LLAMA_READY_TIMEOUT_MS: '60000' }
	});
	const page = await app.firstWindow();
	const onChat = async () => (await until(async () => page.url().startsWith(UI), 40000)) !== null;

	check('the app opened the chat page from the fake model', await onChat());
	await page.waitForFunction(() => Boolean(window.desktop?.services), null, { timeout: 30000 });

	const size = async (width, height) => {
		await setViewport(app, page, width, height, 500);
		const inner = await page.evaluate(() => window.innerWidth);
		if (Math.abs(inner - width) > 2) throw new Error(`the window did not become ${width}px wide (innerWidth ${inner})`);
	};
	const overflow = () => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
	const home = async () => { await page.evaluate(() => { location.hash = '#/home'; }); await page.waitForTimeout(800); };
	const SHOT_DIR = process.env.SHOTS || path.join(os.tmpdir(), 'margin-switch-shots');
	fs.mkdirSync(SHOT_DIR, { recursive: true });
	const shot = async (name) => page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) }).catch(() => undefined);
	const modelPage = async (id) => { await page.evaluate((x) => { location.hash = `#/models/${x}`; }, id); await page.getByTestId('model-use').waitFor({ timeout: 30000 }); await page.waitForTimeout(300); };
	/** What "Use this model" does for a person: open the model's page, press the button, read the question, press Switch. The window is replaced while the app works. */
	const switchTo = async (id, tag) => {
		await modelPage(id);
		await page.getByTestId('model-use-button').click();
		const dialog = page.getByRole('alertdialog');

		await dialog.waitFor({ timeout: 10000 });
		const words = await dialog.innerText();

		await page.waitForTimeout(500); // the dialog has finished fading in
		await shot(`confirm-${tag}`);
		const buttons = await dialog.getByRole('button').all();

		await dialog.getByRole('button', { name: 'Switch' }).click();

		return { words, buttons: buttons.length };
	};
	/** The change is over: the record is no longer pending, the model answers, and the window is back on the chat page. */
	const settled = async (previous) => until(async () => record() && record().state !== 'pending' && record().at !== previous && (await health()) === 200 && page.url().startsWith(UI), 90000);

	let current = OLD;
	const widths = [[1440, 900], [1024, 768], [768, 1024], [390, 844]];

	for (const [index, [width, height]] of widths.entries()) {
		const target = index % 2 === 0 ? ALPHA : BETA;
		const tag = `${width}`;

		await size(width, height);
		await home();
		const lastAt = record()?.at ?? 0;

		// ---- success -------------------------------------------------------------------------------------------------------
		await modelPage(target.id);
		check(`${tag}: the model's page has Use this model, enabled, with no reason against it`, (await page.getByTestId('model-use-button').isEnabled()) && (await page.getByTestId('model-use-blocked').count()) === 0);
		const box = await page.getByTestId('model-use-button').boundingBox();

		check(`${tag}: the button is a tap target of at least 44px on touch widths`, width >= 1024 || box.height >= 44);
		const o0 = await overflow();

		check(`${tag}: no horizontal overflow on the model's page (${o0.scroll} <= ${o0.client})`, o0.scroll <= o0.client);
		check(`${tag}: the right nav is there on the model's page`, navOk(await navKind(page), width));
		await shot(`model-${tag}`);
		const asked = await switchTo(target.id, tag);

		check(`${tag}: the question says what will happen, that it can take minutes, and that Margin goes back to ${current.label}`, asked.words.includes(`stop the chat model and load ${target.label}`) && /a minute or more/.test(asked.words) && asked.words.includes(`goes back to ${current.label}`));
		check(`${tag}: one decision: Cancel and Switch only`, asked.buttons === 2);
		check(`${tag}: the switch to ${target.label} finished (committed)`, Boolean(await settled(lastAt)) && record().state === 'done');
		check(`${tag}: server.env points at the new model`, envKey('MODEL_FILE') === target.file);
		check(`${tag}: ...and its drafter, or none (a key the new model has no file for is removed)`, target.drafter ? envKey('MTP_FILE') === target.drafter : !env().includes('MTP_FILE='));
		check(`${tag}: the other lines of server.env are kept (the CRLF line too)`, env().startsWith('CONTEXT=65536\r\nSOMETHING_ELSE=kept\n'));
		check(`${tag}: the fake server was started with the new model and its drafter`, starts().at(-1)?.model === target.file && starts().at(-1)?.drafter === (target.drafter ?? null));
		check(`${tag}: no model file was deleted`, MODELS.every((m) => fs.existsSync(path.join(data, 'models', m.file))));
		await home();
		const notice = page.getByTestId('model-switch-notice');

		await notice.waitFor({ timeout: 30000 });
		check(`${tag}: Home says what happened, once`, (await page.getByTestId('model-switch-sentence').innerText()) === `Margin is now using ${target.label}.` && (await notice.getAttribute('data-state')) === 'done');
		const o = await overflow();

		check(`${tag}: no horizontal overflow (${o.scroll} <= ${o.client})`, o.scroll <= o.client);
		check(`${tag}: the right nav is there`, navOk(await navKind(page), width));
		const close = await page.getByTestId('model-switch-close').boundingBox();

		check(`${tag}: the close button is a tap target of at least 44px on touch widths`, width >= 1024 || (close.width >= 44 && close.height >= 44));
		await page.getByTestId('model-switch-close').click();
		check(`${tag}: closing it removes it and the store remembers it was seen`, (await notice.count()) === 0 && Boolean(await until(async () => record().seen === true, 5000)) && (await api()).switch.seen === true);
		current = target;

		// ---- rollback ------------------------------------------------------------------------------------------------------
		const envBefore = env();
		const startsBefore = starts().length;
		const at = record().at;

		await switchTo(BAD.id, `${tag}-bad`);
		check(`${tag}: the switch to a model this llama.cpp cannot load went back`, Boolean(await settled(at)) && record().state === 'rolled-back');
		check(`${tag}: server.env is as it was before`, env() === envBefore);
		check(`${tag}: the model that answers is the old one again, with its drafter, started once more`, starts().length === startsBefore + 2 && starts().at(-1)?.model === current.file && starts().at(-1)?.drafter === (current.drafter ?? null) && starts().at(-2)?.model === BAD.file);
		await home();
		await page.getByTestId('model-switch-notice').waitFor({ timeout: 30000 });
		const sentence = await page.getByTestId('model-switch-sentence').innerText();

		check(`${tag}: Home says in one sentence what happened`, sentence === `${BAD.label} did not start, so Margin went back to ${current.label}. It needs a newer llama.cpp than the one Margin has.`);
		check(`${tag}: ...and the sentence holds no path or file name`, !/\/|\.gguf/.test(sentence));
		const o2 = await overflow();

		check(`${tag}: no horizontal overflow after a rollback (${o2.scroll} <= ${o2.client})`, o2.scroll <= o2.client);
		await page.getByTestId('model-switch-close').click();
		check(`${tag}: the failed change can be closed too`, (await page.getByTestId('model-switch-notice').count()) === 0);
	}

	// ---- the page says why it cannot switch ------------------------------------------------------------------------------------
	await size(1440, 900);
	await home();
	await modelPage(current.id);
	check('the model in use: the button is disabled and says why', !(await page.getByTestId('model-use-button').isEnabled()) && (await page.getByTestId('model-use-blocked').innerText()) === 'This is the model Margin is chatting with now.');
	await shot('model-in-use-1440');

	// ---- a page with only its page token cannot start a switch ------------------------------------------------------------------
	const frozen = env();
	const refused = await page.evaluate(async (store) => {
		const token = (await (await fetch(`${store}/api/ui-token`)).json()).token;
		const response = await fetch(`${store}/api/models/switch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ id: 'alpha' }) });

		return { status: response.status, body: await response.json() };
	}, STORE);

	check('a page with only its page token is refused (403) and nothing changes', refused.status === 403 && /needs the Margin app itself/.test(refused.body.error) && env() === frozen);
	check('the model is still answering after all of it', (await health()) === 200);
} catch (error) {
	failed = true;
	console.log('FAIL', error?.stack || error);
} finally {
	await app?.close().catch(() => undefined);
	for (const s of starts()) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ } }
	try { process.kill(-model.pid, 'SIGKILL'); } catch { /* gone */ }
	store.kill('SIGKILL');
	fs.rmSync(tmp, { recursive: true, force: true });
}
const isFree = (p) => new Promise((r) => net.connect(p, '127.0.0.1').on('connect', function () { this.destroy(); r(false); }).on('error', () => r(true)));
let portsFree = [false];

// SIGKILL is asked, not instant: give the system up to 5 s to release the ports (a process that really stayed up still fails this)
for (let i = 0; i < 50 && !portsFree.every(Boolean); i++) {
	portsFree = await Promise.all([UI_PORT, STORE_PORT].map(isFree));
	if (!portsFree.every(Boolean)) await new Promise((r) => setTimeout(r, 100));
}

check('the spec stopped everything it started (its ports are free)', portsFree.every(Boolean));
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(failed || results.some((r) => !r) ? 1 : 0);
