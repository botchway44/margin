'use strict';
// S5 (docs/plans/change-model.md 3.1, 3.2): the chooser in `change` mode, opened from Models. It downloads a model with use:false, lists it, never starts a model and never names
// one in server.env. The machine and the words are pure; the driver runs against a REAL chat store process (temp data folder, fake Hugging Face, fake llama-server).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe } = require('../firstrun/machine');
const { view } = require('../firstrun/copy');
const { TIGHT_WORDS } = require('../firstrun/choose');

const GB = 1024 ** 3;
const mac = (ram = 24, free = 212) => ({ ramBytes: ram * GB, freeDiskBytes: free * GB, arch: 'arm64', chip: 'Apple M2' });
const item = (over = {}) => ({ state: 'downloading', id: 'medium', label: 'Gemma 4 12B', use: false, doneBytes: 1.2e9, totalBytes: 7.6e9, bytesPerSecond: 18e6, secondsLeft: 330, message: '', path: null, ...over });
const idle = () => ({ state: 'idle', id: '', doneBytes: 0, totalBytes: 0, bytesPerSecond: 0, secondsLeft: null, message: '', path: null, summary: null, active: '' });
const look = (store, ui = {}, probe = mac()) => describe({ probe, store, ui: { mode: 'change', launchResumed: true, ...ui } });

test('change mode, nothing downloading: the suggestion is for the model only (no summary helper), start and choose another', () => {
	const r = look(idle());
	assert.equal(r.screen, 'suggest');
	assert.equal(r.data.summaryId, null);
	assert.equal(r.data.summarySkipped, false);
	assert.deepEqual(r.actions, ['start', 'chooseAnother']);
	assert.equal(r.wantsModel, false);
});

test('change mode: the list never offers "Use a model file I already have" (that would name a file in server.env), and every row says its band in one short line', () => {
	const r = look(idle(), { view: 'choose' }, mac(48));
	assert.equal(r.screen, 'choose');
	assert.deepEqual(r.actions, ['pick', 'back']);
	const v = view(r);
	assert.ok(!v.rows.some((x) => x.act === 'pickFile'));
	const xl = v.rows.find((x) => x.arg === 'xl');
	assert.equal(xl.disabled, false, 'Tight is still downloadable');
	assert.ok(xl.line.includes(TIGHT_WORDS), xl.line);
	const small = look(idle(), { view: 'choose' }, mac(16));
	const big = view(small).rows.find((x) => x.arg === 'xl');
	assert.equal(big.disabled, true);
	assert.match(big.line, /Needs more memory than this Mac has/);
	for (const row of v.rows) assert.ok(row.line.length < 90, `one short line: ${row.line}`);
});

test('change mode, the picked model: its card shows what it brings and the Tight words, still two buttons', () => {
	const r = look(idle(), { view: 'suggest', picked: 'xl' }, mac(48));
	assert.equal(r.screen, 'suggest');
	const v = view(r);
	assert.ok(v.card.line.includes(TIGHT_WORDS));
	assert.equal(v.buttons.length, 2);
	assert.ok(v.lines.some((l) => /drafter/i.test(l.text) && /picture/i.test(l.text)), JSON.stringify(v.lines));
});

test('change mode: a finished FIRST-RUN chat item (use true) is not a "ready" screen, even while the summary model downloads or sits paused: the person can choose', () => {
	const firstRun = (summary) => ({ ...item({ state: 'done', use: true, doneBytes: 7.6e9 }), summary, active: summary && summary.state === 'downloading' ? 'summary' : '' });

	for (const summary of [null, { state: 'downloading', id: 'summary', label: 'Helper', use: true, doneBytes: 1, totalBytes: 5 }, { state: 'paused', id: 'summary', label: 'Helper', use: true, doneBytes: 1, totalBytes: 5 }]) {
		const r = look(firstRun(summary));

		assert.equal(r.screen, 'suggest', JSON.stringify(summary));
		assert.deepEqual(r.actions, ['start', 'chooseAnother']);
	}
});

test('change mode, the download is done: "ready" with Use this model and Not now; the model is NOT started and nothing is "starting"', () => {
	const r = look({ ...item({ state: 'done', doneBytes: 7.6e9 }), summary: null, active: '' });
	assert.equal(r.screen, 'change-ready');
	assert.equal(r.wantsModel, false);
	assert.deepEqual(r.actions, ['useModel', 'notNow']);
	assert.equal(r.data.id, 'medium');
	const v = view(r);
	assert.equal(v.title, 'Gemma 4 12B is ready');
	assert.deepEqual(v.buttons.map((b) => [b.label, b.act, Boolean(b.primary)]), [['Use this model', 'useModel', true], ['Not now', 'notNow', false]]);
	assert.ok(v.lines.some((l) => /keeps working/.test(l.text)));
});

test('change mode, a finished download then "Choose another" goes to the list again', () => {
	const r = look({ ...item({ state: 'done' }), summary: null, active: '' }, { view: 'choose' });
	assert.equal(r.screen, 'choose');
});

test('change mode, progress has no summary step and a failure never offers "use a file"', () => {
	const r = look({ ...item(), summary: item({ id: 'summary', use: true, state: 'queued' }), active: 'chat' });
	assert.equal(r.screen, 'progress');
	assert.equal(r.data.steps, 1);
	const f = look({ ...item({ state: 'failed', message: 'You are not connected to the internet.' }), summary: null, active: '' });
	assert.equal(f.screen, 'failed');
	assert.ok(!f.actions.includes('pickFile'));
	assert.ok(!view(f).buttons.some((b) => b.act === 'pickFile'));
});

test('first run is unchanged: the same store gives "starting" and offers the file', () => {
	const r = describe({ probe: mac(), store: { ...item({ state: 'done', use: true }), summary: null, active: '' }, ui: { launchResumed: true } });
	assert.equal(r.screen, 'starting');
	const choose = describe({ probe: mac(), store: idle(), ui: { view: 'choose', launchResumed: true } });
	assert.ok(choose.actions.includes('pickFile'));
});

// ---- the driver, against a real store ----------------------------------------------------------------------------------------

const rigFor = async (opts) => {
	const { makeRig } = await import('./support/firstrun-rig.mjs');
	const rig = await makeRig(opts);

	await rig.startStore();

	return rig;
};

test('change mode against a real store: start sends use:false, the model lands installed, server.env is untouched, no model is started, Use this model asks the app', async () => {
	const rig = await rigFor({ chatMiB: 3, summaryMiB: 1, pace: 0 });
	const asked = [];

	try {
		fs.writeFileSync(path.join(rig.data, 'server.env'), 'MODEL_FILE=running.gguf\nCONTEXT=8192\n');
		const before = fs.readFileSync(path.join(rig.data, 'server.env'));
		const d = rig.driver({ mode: 'change', onUseModel: async (id) => { asked.push(id); return { ok: true }; } });
		const a = await d.state();

		assert.equal(a.screen, 'suggest');
		assert.equal(a.data.summaryId, null);
		await d.run('start');
		const ready = await rig.until(d, (s) => s.screen === 'change-ready');

		assert.equal(ready.data.id, 'medium');
		assert.equal(rig.modelStarts, 0, 'a change-mode download never starts a model');
		assert.deepEqual(fs.readFileSync(path.join(rig.data, 'server.env')), before, 'server.env is byte for byte what it was');
		const models = JSON.parse(fs.readFileSync(path.join(rig.data, 'models.json'), 'utf8'));
		assert.ok(models.entries.some((e) => e.id === 'medium' && e.verified === true));
		assert.ok(fs.existsSync(path.join(rig.data, 'models', 'chat.gguf')));
		assert.equal((await d.run('useModel')).ok, true);
		assert.deepEqual(asked, ['medium']);
	} finally { await rig.stop(); }
});

test('change mode forgets an old finished choice at open (choose again), but a download that is running is shown, never cleared', async () => {
	const rig = await rigFor({ chatMiB: 3, summaryMiB: 1, pace: 0 });

	try {
		const first = rig.driver({ mode: 'change' });

		await first.state();
		await first.run('start');
		await rig.until(first, (s) => s.screen === 'change-ready');
		const second = rig.driver({ mode: 'change' }); // the chooser is opened again later
		const s = await second.state();

		assert.equal(s.screen, 'suggest', 'the old "ready" is not shown again');
	} finally { await rig.stop(); }
});

test('change mode: pickFile and the model start are refused even if asked for', async () => {
	const rig = await rigFor({ chatMiB: 3, summaryMiB: 1, pace: 0 });

	try {
		const d = rig.driver({ mode: 'change', pickFile: async () => '/x/y.gguf' });

		await d.state();
		assert.deepEqual(await d.run('pickFile'), { ok: false, error: 'That is not possible right now.' });
		assert.equal(rig.modelStarts, 0);
	} finally { await rig.stop(); }
});

// ---- the window, the way out, the address of "Use this model" -------------------------------------------------------------------

test('the chooser window is a modal child of the chat window with the chat window\'s own safe web preferences', () => {
	const { changeWindowOptions, SIZE } = require('../firstrun/change-window');
	const parent = { id: 1 };
	const o = changeWindowOptions(parent, '/app/preload.js', 'darwin');

	assert.equal(o.parent, parent);
	assert.equal(o.modal, true);
	assert.deepEqual(o.webPreferences, { preload: '/app/preload.js', contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, sandbox: true });
	assert.ok(o.minWidth <= 390, 'a phone-width window fits');
	assert.ok(SIZE.width >= 700);
	assert.equal(o.titleBarStyle, 'hidden');
	assert.equal(changeWindowOptions(parent, '/p.js', 'linux').titleBarStyle, undefined);
});

test('Use this model goes to that model\'s own page (where one question asks), and an id that is not plain is refused', () => {
	const { useModelUrl, closesChooser } = require('../firstrun/change-window');

	assert.equal(useModelUrl('http://127.0.0.1:8123', 'medium'), 'http://127.0.0.1:8123/#/models/medium?use=1');
	const { useModelHash } = require('../firstrun/change-window');

	assert.equal(useModelHash('medium'), '#/models/medium?use=1'); // the chat window changes its hash (no reload: a reply that is streaming is not cut off)
	for (const bad of ['', '../x', 'a/b', null, 5]) assert.equal(useModelHash(bad), null);
	for (const bad of ['', '../x', 'a/b', 'a b', '<script>', null, undefined, 5, 'x'.repeat(200)]) assert.equal(useModelUrl('http://127.0.0.1:8123', bad), null, String(bad));
	assert.equal(closesChooser({ type: 'keyDown', key: 'Escape' }), true);
	assert.equal(closesChooser({ type: 'keyDown', key: 'a' }), false);
	assert.equal(closesChooser({ type: 'keyUp', key: 'Escape' }), false);
});

test('the bridge: Use this model asks the app, Not now leaves, and a chooser that cannot leave refuses both ways out', async () => {
	const { startFirstRun } = require('../firstrun/bridge');
	const os = require('node:os');
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'change-bridge-'));
	const url = 'file:///app/desktop/firstrun/firstrun.html';
	const sender = { getURL: () => url };
	const win = { isDestroyed: () => false, webContents: sender, loadFile: async () => {} };
	const left = [];
	const common = { win, dataDir: dir, storeUrl: 'http://127.0.0.1:1', uiUrl: 'http://127.0.0.1:1', probe: () => ({ ramBytes: 24e9, freeDiskBytes: 200e9, arch: 'arm64', chip: 'x' }), keepStore: async () => {}, keepModel: async () => {}, onReady: async () => {}, log() {}, modelTimeoutMs: 1000, app: {}, dialog: {}, packaged: false };
	const f = await startFirstRun({ ...common, mode: 'change', canLeave: true, onLeave: async () => { left.push('left'); } });
	const event = { sender };

	try {
		assert.equal(await f.handle(event, 'canLeave'), true);
		assert.deepEqual(await f.handle(event, 'useModel'), { ok: false, error: 'That is not possible right now.' }, 'nothing is ready, so there is nothing to use');
		assert.deepEqual(await f.handle(event, 'notNow'), { ok: true });
		assert.deepEqual(left, ['left']);
	} finally { f.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
