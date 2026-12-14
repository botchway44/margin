'use strict';
// C-90 step 3: where the app goes at open, who may call the first-run bridge, and that an install that already has a model opens exactly as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { startRoute, isFirstRunUrl } = require('../firstrun/gate');
const { startFirstRun } = require('../firstrun/bridge');
const { checkSetup } = require('../lib');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'firstrun-bridge-'));
const gguf = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(64)])); };

/** A Mac with the runtime tools (a llama-server and uv on PATH) and, optionally, a model file somewhere run.sh looks. */
function mac({ model = null, tools = true } = {}) {
	const home = tmp();
	const bin = path.join(home, 'bin');

	fs.mkdirSync(bin);
	if (tools) for (const name of ['llama-server', 'uv']) { fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n'); fs.chmodSync(path.join(bin, name), 0o755); }
	if (model) gguf(path.join(home, model));

	return { HOME: home, PATH: bin, MARGIN_DATA_DIR: path.join(home, '.margin') };
}
const route = (env, modelUp = false) => startRoute({ modelUp, setup: modelUp ? null : checkSetup(env, fs) });

test('an install that already has a model opens exactly as before: straight to the chat, never first run', () => {
	assert.equal(route(mac({ model: '.margin/models/qwen.gguf' })), 'chat');
});

test('the legacy Qwen4 shards under LM Studio still count: no first run', () => {
	assert.equal(route(mac({ model: '.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf' })), 'chat');
});

test('a model already answering on its port: the chat, with nothing checked at all', () => {
	assert.equal(route(mac({ tools: false }), true), 'chat');
});

test('a Mac with the tools but no model file: first run', () => {
	assert.equal(route(mac()), 'firstrun');
});

test('where the app goes: only a missing model means first run; another missing part no longer has a page of its own (run.sh says what failed)', () => {
	const items = (...missing) => ({ ok: missing.length === 0, items: ['llama-server', 'model', 'uv'].map((id) => ({ id, ok: !missing.includes(id) })) });
	assert.equal(startRoute({ modelUp: false, setup: items('model') }), 'firstrun');
	assert.equal(startRoute({ modelUp: false, setup: items() }), 'chat');
	assert.equal(startRoute({ modelUp: false, setup: items('llama-server', 'model') }), 'firstrun', 'a model is what first run supplies; the app brings its own programs');
	assert.equal(startRoute({ modelUp: false, setup: items('uv') }), 'chat', 'a model but no uv: the old setup page is gone, run.sh reports it');
	assert.equal(startRoute({ modelUp: true, setup: null }), 'chat');
});

test('the app counts as being in Applications when it is not a packaged Mac app (a dev run), or when the test says so', () => {
	const { inApplications } = require('../firstrun/gate');
	const app = (yes) => ({ isInApplicationsFolder: () => yes });
	assert.equal(inApplications({ packaged: false, platform: 'darwin', env: {}, app: app(false) }), true, 'a dev run');
	assert.equal(inApplications({ packaged: true, platform: 'linux', env: {}, app: app(false) }), true);
	assert.equal(inApplications({ packaged: true, platform: 'darwin', env: {}, app: app(false) }), false, 'the real packaged app run from a disk image');
	assert.equal(inApplications({ packaged: true, platform: 'darwin', env: {}, app: app(true) }), true);
	// the packaged smoke test cannot copy the app into /Applications: only a test run (MARGIN_TEST=1) may say it is there
	assert.equal(inApplications({ packaged: true, platform: 'darwin', env: { MARGIN_TEST: '1', MARGIN_IN_APPLICATIONS: '1' }, app: app(false) }), true);
	assert.equal(inApplications({ packaged: true, platform: 'darwin', env: { MARGIN_IN_APPLICATIONS: '1' }, app: app(false) }), false, 'the flag alone does nothing');
});

test('only the first-run page file gets the bridge', () => {
	assert.equal(isFirstRunUrl('file:///Applications/Margin.app/Contents/Resources/app.asar/desktop/firstrun/firstrun.html'), true);
	assert.equal(isFirstRunUrl('file:///x/firstrun/firstrun.html?a=1'), true);
	for (const href of ['http://127.0.0.1:8123/', 'http://evil.test/firstrun/firstrun.html', 'file:///x/loading.html', 'file:///x/firstrun/firstrun.html.evil', 'file:///x/other/firstrun.html', 'data:text/html,hi', '']) assert.equal(isFirstRunUrl(href), false, href);
});

/** Run preload.js with a fake electron, as the page at `href`. Returns what it exposed and the IPC calls the exposed functions make. */
function preloadAt(href, isMainFrame = true) {
	const exposed = {};
	const calls = [];
	const scripts = [];
	const electron = { webFrame: { executeJavaScript: (code) => { scripts.push(code); return Promise.resolve(); } }, contextBridge: { exposeInMainWorld: (name, value) => { exposed[name] = value; } }, ipcRenderer: { invoke: (...a) => { calls.push(a); return Promise.resolve(null); }, on: () => {} } };

	vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8'), { require: (name) => (name === 'electron' ? electron : null), location: { href }, process: { platform: 'darwin', isMainFrame } });

	return { desktop: exposed.desktop, calls, scripts };
}

test('preload: the chat page (and any page that is not the first-run file) has NO firstrun bridge', () => {
	for (const href of ['http://127.0.0.1:8123/#/home', 'file:///x/loading.html', 'https://example.com/firstrun/firstrun.html', 'data:text/html,x']) {
		const { desktop } = preloadAt(href);
		assert.equal(desktop.firstrun, undefined, href);
		assert.equal(typeof desktop.workspace, 'function', 'the chat bridge is untouched');
	}
});

test('preload: the first-run page gets exactly state, start, pause, resume, cancel, skip, pickFile, checkAgain (and go), each on the one channel', async () => {
	const { desktop, calls } = preloadAt('file:///x/desktop/firstrun/firstrun.html');
	assert.deepEqual(Object.keys(desktop.firstrun).sort(), ['cancel', 'checkAgain', 'go', 'pause', 'pickFile', 'resume', 'skip', 'start', 'state']);
	for (const name of ['state', 'start', 'pause', 'resume', 'cancel', 'skip', 'pickFile', 'checkAgain']) await desktop.firstrun[name]();
	assert.deepEqual(calls.map((c) => c.slice(0, 2)), ['state', 'start', 'pause', 'resume', 'cancel', 'skip', 'pickFile', 'checkAgain'].map((n) => ['desktop:firstrun', n]));
	assert.equal(desktop.firstrun.go(7), null, 'go takes an action name only');
});

test('preload: a frame inside the page gets NO bridge at all, and loses WebRTC before any page script', () => {
	const { desktop, scripts } = preloadAt('http://127.0.0.1:8123/', false);

	assert.equal(desktop, undefined);
	assert.equal(scripts.length, 1);
	for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) assert.ok(scripts[0].includes(name), name);
	assert.equal(preloadAt('http://127.0.0.1:8123/', true).scripts.length, 0, 'the chat page itself is left alone (voice needs mediaDevices)');
});

test('the handler answers the first-run page of the app window and nobody else', async () => {
	const dir = tmp();
	const page = { url: 'file:///x/firstrun/firstrun.html' };
	const webContents = { getURL: () => page.url };
	const win = { loadFile: async () => {}, webContents, isDestroyed: () => false };
	const logs = [];
	const f = await startFirstRun({ win, dataDir: dir, storeUrl: 'http://127.0.0.1:1', uiUrl: 'http://127.0.0.1:2', app: {}, dialog: {}, packaged: false, log: (l) => logs.push(l), keepStore: async () => {}, keepModel: async () => {}, openLog() {}, probe: () => ({ ramBytes: 24 * 1024 ** 3, freeDiskBytes: 200 * 1024 ** 3, arch: 'arm64', chip: 'test' }), onReady: async () => {}, modelTimeoutMs: 1000 });

	try {
		const state = await f.handle({ sender: webContents }, 'state');
		assert.equal(state.screen, 'preparing', 'the store does not answer on that port');
		assert.deepEqual(await f.handle({ sender: webContents }, 'start'), { ok: false, error: 'That is not possible right now.' });
		assert.deepEqual(await f.handle({ sender: webContents }, 'rm-rf'), { ok: false, error: 'not allowed' });
		assert.equal(await f.handle({ sender: { getURL: () => page.url } }, 'state'), null, 'another window');
		page.url = 'http://127.0.0.1:8123/#/home';
		assert.equal(await f.handle({ sender: webContents }, 'state'), null, 'the same window after it moved on to the chat');
	} finally { f.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the mock keychain flag is added to every throwaway launch, once, beside the profile', async () => {
	const { launchArgs } = await import('./helpers/launch.mjs');
	const a = launchArgs(['.'], () => '/tmp/p');
	assert.deepEqual(a, ['.', '--user-data-dir=/tmp/p', '--use-mock-keychain']);
	assert.deepEqual(launchArgs(['.', '--user-data-dir=/x', '--use-mock-keychain']), ['.', '--user-data-dir=/x', '--use-mock-keychain'], 'never doubled');
	assert.equal(launchArgs(['.', '--user-data-dir=/x']).filter((x) => x === '--use-mock-keychain').length, 1);
});

test('the handler takes a probe from outside, so the answer does not depend on this computer (a Linux x64 CI runner gave "unsupported")', async () => {
	const dir = tmp();
	const webContents = { getURL: () => 'file:///x/firstrun/firstrun.html' };
	const win = { loadFile: async () => {}, webContents, isDestroyed: () => false };
	const f = await startFirstRun({ win, dataDir: dir, storeUrl: 'http://127.0.0.1:1', uiUrl: 'http://127.0.0.1:2', app: {}, dialog: {}, packaged: false, log() {}, keepStore: async () => {}, keepModel: async () => {}, openLog() {}, onReady: async () => {}, modelTimeoutMs: 1000, probe: () => ({ ramBytes: 24 * 1024 ** 3, freeDiskBytes: 1e11, arch: 'x64', chip: 'Intel' }) });

	try { assert.equal((await f.handle({ sender: webContents }, 'state')).screen, 'unsupported'); } finally { f.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the model port: down starts it, up does nothing, a LOADING llama-server (503) is waited for, only a stranger is named as the reason', async () => {
	const { modelPortAnswer } = require('../firstrun/gate');
	const started = [];
	const start = async () => { started.push(1); return { ok: true }; };
	const only = (ok, foreign) => async () => ({ ok, foreign });

	assert.deepEqual(await modelPortAnswer({ here: 'down', port: '8123', listeners: only([], []), start }), { ok: true });
	assert.equal(started.length, 1);
	assert.equal(await modelPortAnswer({ here: 'up', port: '8123', listeners: only([], []), start }), undefined);
	assert.equal(await modelPortAnswer({ here: 'alive', port: '8123', listeners: only([11], []), start }), undefined, 'a loading llama-server: keep waiting');
	assert.equal(await modelPortAnswer({ here: 'alive', port: '8123', listeners: only([11], [22]), start }), undefined, 'ANY llama-server on the port is enough');
	const stranger = await modelPortAnswer({ here: 'alive', port: '8123', listeners: only([], [22]), start });
	assert.equal(stranger.ok, false);
	assert.match(stranger.error, /Something else is answering/);
	assert.equal(started.length, 1, 'nothing was started for any of the alive cases');
});

// C-333 review: the page's "can I go back?" is answered by the handle that owns the page, never by a stopped older one.
test('a stopped first-run handle answers nothing; the newer one answers "can leave" for itself (first run, then "Set up a model" later; and the other way round)', async () => {
	const url = 'file:///app/desktop/firstrun/firstrun.html';
	const sender = { getURL: () => url };
	const win = { isDestroyed: () => false, webContents: sender, loadFile: async () => {} };
	const common = { win, dataDir: tmp(), storeUrl: 'http://127.0.0.1:1', uiUrl: 'http://127.0.0.1:1', probe: async () => ({ ramBytes: 24e9, freeDiskBytes: 200e9, arch: 'arm64', chip: 'x' }), keepStore: async () => {}, keepModel: async () => {}, onReady: async () => {}, log: () => {}, modelTimeoutMs: 1000, app: {}, dialog: {}, packaged: false };
	const left = [];
	const first = await startFirstRun({ ...common }); // first run: no way back
	const event = { sender };

	assert.equal(await first.handle(event, 'canLeave'), false);
	first.stop();
	const fromChat = await startFirstRun({ ...common, canLeave: true, onLeave: async () => { left.push('chat'); } }); // "Set up a model" from the chat
	assert.equal(await first.handle(event, 'canLeave'), null, 'the stopped handle no longer answers');
	assert.equal(await first.handle(event, 'state'), null);
	assert.equal(await fromChat.handle(event, 'canLeave'), true);
	fromChat.stop();
	const again = await startFirstRun({ ...common }); // a later chooser that cannot go back

	assert.equal(await fromChat.handle(event, 'canLeave'), null);
	assert.equal(await fromChat.handle(event, 'leave'), null, 'a stopped handle cannot leave either');
	assert.equal(await again.handle(event, 'canLeave'), false);
	assert.deepEqual(await again.handle(event, 'leave'), { ok: false, error: 'not allowed' }, 'no way back from this one');
	assert.deepEqual(left, []);
	again.stop();
});
