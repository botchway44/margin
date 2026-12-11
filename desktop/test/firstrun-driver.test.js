'use strict';
// C-90 step 3: the driver, against a REAL chat store process on a spare port (temp data folder), a fake Hugging Face (Range/206, cut after N bytes,
// wrong bytes, offline) and a fake llama-server (/health 503 for 3 s, then 200). Nothing of the owner's is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rigFor = async (opts) => {
	const { makeRig } = await import('./support/firstrun-rig.mjs');
	const rig = await makeRig(opts);

	await rig.startStore();

	return rig;
};
const both = (s) => s.screen === 'starting' || s.screen === 'ready';

test('the whole happy path: suggestion, one click, step 1, step 2, starting (503 for 3 s), ready, and the files and server.env are in place', async () => {
	const rig = await rigFor();
	const opened = [];
	const d = rig.driver({ onReady: async () => opened.push('chat') });

	try {
		const a = await d.state();
		assert.equal(a.screen, 'suggest');
		assert.deepEqual([a.data.chatId, a.data.summaryId], ['medium', 'summary']);
		await d.run('start');
		const step1 = await rig.until(d, (s) => s.screen === 'progress' || s.screen === 'checking');
		assert.equal(step1.data.step, 1);
		assert.equal(step1.data.steps, 2);
		const step2 = await rig.until(d, (s) => s.data.step === 2 || both(s));
		assert.ok(step2.data.step === 2 || both(step2));
		const starting = await rig.until(d, (s) => s.screen === 'starting');
		assert.equal(starting.wantsModel, true);
		assert.equal(rig.modelStarts, 1, 'the model is started once');
		const ready = await rig.until(d, (s) => s.screen === 'ready', 20);
		assert.equal(ready.screen, 'ready');
		assert.deepEqual(opened, ['chat']);
		assert.ok(fs.existsSync(path.join(rig.data, 'models', 'chat.gguf')));
		assert.ok(fs.existsSync(path.join(rig.data, 'models-summary', 'helper.gguf')));
		const env = fs.readFileSync(path.join(rig.data, 'server.env'), 'utf8');
		assert.match(env, /MODEL_FILE=chat\.gguf/);
		assert.match(env, /SUMMARY_FILE=helper\.gguf/);
	} finally { await rig.stop(); }
});

test('offline: the download fails with a plain reason; the same click works once the network is back', async () => {
	const rig = await rigFor();
	const d = rig.driver();

	try {
		rig.hf.set({ offline: true });
		await d.state();
		await d.run('start');
		const failed = await rig.until(d, (s) => s.screen === 'failed');
		assert.equal(failed.data.kind, 'offline');
		assert.deepEqual(failed.actions, ['start', 'pickFile']);
		rig.hf.set({ offline: false });
		await d.run('start');
		await rig.until(d, (s) => s.screen === 'progress' || s.screen === 'checking' || both(s));
	} finally { await rig.stop(); }
});

test('the connection is cut at 2 MB: "line cut", the bytes are kept, Resume carries on from there (a Range request) and it completes', async () => {
	const rig = await rigFor({ chatMiB: 6 });
	const d = rig.driver();

	try {
		rig.hf.set({ dropAt: 2 * 1024 * 1024 });
		await d.state();
		await d.run('start');
		const cut = await rig.until(d, (s) => s.screen === 'failed');
		assert.equal(cut.data.kind, 'line-cut');
		assert.deepEqual(cut.actions, ['resume']);
		assert.ok(cut.data.doneBytes >= 2 * 1024 * 1024 - 65536, `kept ${cut.data.doneBytes}`);
		await d.run('resume');
		await rig.until(d, (s) => s.data.step === 2 || both(s));
		assert.ok(rig.hf.hits.some((h) => h.range && /^bytes=[1-9]\d*-$/.test(h.range)), 'the second request asked for the rest only');
	} finally { await rig.stop(); }
});

test('wrong bytes: a checksum failure, nothing gets its final name, and "download again" works once the server is right', async () => {
	const rig = await rigFor({ chatMiB: 3 });
	const d = rig.driver();

	try {
		rig.hf.set({ wrong: ['chat.gguf'] });
		await d.state();
		await d.run('start');
		const bad = await rig.until(d, (s) => s.screen === 'failed');
		assert.equal(bad.data.kind, 'checksum');
		assert.ok(!fs.existsSync(path.join(rig.data, 'models', 'chat.gguf')), 'a file that did not match is never kept');
		rig.hf.set({ wrong: [] });
		await d.run('start');
		await rig.until(d, (s) => s.data.step === 2 || both(s));
	} finally { await rig.stop(); }
});

test('the summary helper fails: the chat model is done, a Continue screen shows, and after Continue the model starts and the chat opens', async () => {
	const rig = await rigFor({ chatMiB: 2, summaryMiB: 2 });
	const d = rig.driver();

	try {
		rig.hf.set({ wrong: ['helper.gguf'] });
		await d.state();
		await d.run('start');
		const s = await rig.until(d, (x) => x.screen === 'summary-failed');
		assert.equal(s.wantsModel, false);
		assert.equal(rig.modelStarts, 0, 'the model waits for the person to continue');
		assert.ok(fs.existsSync(path.join(rig.data, 'models', 'chat.gguf')), 'the chat model is kept');
		await d.run('continue');
		await rig.until(d, (x) => x.screen === 'ready', 25);
		assert.equal(rig.modelStarts, 1);
	} finally { await rig.stop(); }
});

test('"Skip for now" during the summary step settles it at once and the model starts', async () => {
	const rig = await rigFor({ chatMiB: 2, summaryMiB: 12, pace: 20 });
	const d = rig.driver();

	try {
		await d.state();
		await d.run('start');
		await rig.until(d, (x) => x.data.step === 2 && x.screen === 'progress');
		await d.run('skip');
		await rig.until(d, (x) => x.screen === 'summary-failed');
		await d.run('continue');
		await rig.until(d, (x) => x.screen === 'ready', 25);
	} finally { await rig.stop(); }
});

test('quit and reopen mid-download: a NEW app on the same data folder finds it paused and resumes it by itself, then finishes', async () => {
	const rig = await rigFor({ chatMiB: 10, summaryMiB: 2, pace: 15 });
	let d = rig.driver();

	try {
		await d.state();
		await d.run('start');
		const mid = await rig.until(d, (s) => s.screen === 'progress' && s.data.doneBytes > 1.5 * 1024 * 1024);
		assert.equal(mid.data.step, 1);
		await rig.killStore(); // the app and the store die together
		await rig.startStore();
		d = rig.driver(); // a new app opens
		const first = await d.state();
		assert.ok(['progress', 'checking'].includes(first.screen), `opened on ${first.screen}`);
		assert.equal(first.data.step, 1, 'the same step');
		const done = await rig.until(d, (s) => s.data.step === 2 || both(s), 40);
		assert.ok(done);
		assert.ok(rig.logs.every((l) => !/refused/.test(l)), rig.logs.join('\n'));
	} finally { await rig.stop(); }
});

test('"model did not start": a model that never answers fails after the timeout with the three ways forward; Try again starts it again', async () => {
	const rig = await rigFor({ chatMiB: 2, summaryMiB: 1 });
	const d = rig.driver({ modelTimeoutMs: 1500 });

	try {
		rig.neverLoads = true;
		await d.state();
		await d.run('start');
		await rig.until(d, (s) => s.screen === 'summary-failed' || s.screen === 'starting' || s.screen === 'model-failed', 20);
		const s = await rig.until(d, (x) => x.screen === 'model-failed' || (x.screen === 'summary-failed' && d.run('continue')), 20);
		const failed = s.screen === 'model-failed' ? s : await rig.until(d, (x) => x.screen === 'model-failed', 20);
		assert.deepEqual(failed.actions, ['tryAgain', 'chooseSmaller', 'openLog']);
		const before = rig.modelStarts;
		await d.run('tryAgain');
		await rig.until(d, (x) => x.screen === 'starting');
		assert.equal(rig.modelStarts + rig.modelRestarts, before + 1, 'Try again asks for the model once more');
	} finally { await rig.stop(); }
});

test('"a model file I already have" goes through the bridge: the store links it and the model starts', async () => {
	const rig = await rigFor();
	const own = path.join(rig.tmp, 'mine.gguf');

	fs.writeFileSync(own, Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(4096)]));
	const d = rig.driver({ pickFile: async () => own });

	try {
		rig.hf.set({ offline: true });
		await d.state();
		await d.run('start');
		await rig.until(d, (s) => s.screen === 'failed');
		await d.run('pickFile');
		const s = await rig.until(d, (x) => x.screen === 'starting' || x.screen === 'ready');
		assert.ok(['starting', 'ready'].includes(s.screen));
		assert.match(fs.readFileSync(path.join(rig.data, 'server.env'), 'utf8'), /MODEL_FILE=mine\.gguf/);
	} finally { await rig.stop(); }
});

test('an action the screen does not offer is refused, and nothing is sent to the store', async () => {
	const rig = await rigFor();
	const d = rig.driver();

	try {
		await d.state();
		const r = await d.run('cancel');
		assert.equal(r.ok, false);
		assert.ok(rig.hf.hits.length === 0);
	} finally { await rig.stop(); }
});

test('"a model file I already have" picked FROM the list (screen B) is not stuck on the list: the view resets and the model starts', async () => {
	const rig = await rigFor();
	const own = path.join(rig.tmp, 'mine.gguf');

	fs.writeFileSync(own, Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(4096)]));
	const d = rig.driver({ pickFile: async () => own });

	try {
		await d.state();
		await d.run('chooseAnother');
		assert.equal((await d.state()).screen, 'choose');
		await d.run('pickFile');
		const s = await rig.until(d, (x) => x.screen === 'starting' || x.screen === 'ready');
		assert.notEqual(s.screen, 'choose');
		await rig.until(d, (x) => x.screen === 'ready', 20);
		assert.equal(rig.modelStarts, 1);
	} finally { await rig.stop(); }
});

test('"Choose a smaller model" then a file from the list, after a model that never loaded: the old model is REPLACED, not trusted, and the chat opens on the new one', async () => {
	const rig = await rigFor({ chatMiB: 2, summaryMiB: 1 });
	const own = path.join(rig.tmp, 'smaller.gguf');

	fs.writeFileSync(own, Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(4096)]));
	const d = rig.driver({ modelTimeoutMs: 1200, pickFile: async () => own });

	try {
		rig.neverLoads = true;
		await d.state();
		await d.run('start');
		await rig.until(d, (x) => x.screen === 'summary-failed' || x.screen === 'starting' || x.screen === 'model-failed', 20);
		if ((await d.state()).screen === 'summary-failed') await d.run('continue');
		await rig.until(d, (x) => x.screen === 'model-failed', 20);
		rig.neverLoads = false;
		rig.loadMs = 500;
		await d.run('chooseSmaller');
		assert.equal((await d.state()).screen, 'choose');
		await d.run('pickFile');
		await rig.until(d, (x) => x.screen === 'ready', 20);
		assert.equal(rig.modelRestarts, 1, 'the model the app started before was restarted, so the new file is the one that answers');
		assert.match(fs.readFileSync(path.join(rig.data, 'server.env'), 'utf8'), /MODEL_FILE=smaller\.gguf/);
	} finally { await rig.stop(); }
});

test('"Try again" after a model that did not start restarts it (a port that still answers is not trusted)', async () => {
	const rig = await rigFor({ chatMiB: 2, summaryMiB: 1 });
	const d = rig.driver({ modelTimeoutMs: 1200 });

	try {
		rig.neverLoads = true;
		await d.state();
		await d.run('start');
		await rig.until(d, (x) => x.screen === 'summary-failed' || x.screen === 'starting' || x.screen === 'model-failed', 20);
		if ((await d.state()).screen === 'summary-failed') await d.run('continue');
		await rig.until(d, (x) => x.screen === 'model-failed', 20);
		rig.neverLoads = false;
		rig.loadMs = 300;
		await d.run('tryAgain');
		await rig.until(d, (x) => x.screen === 'ready', 20);
		assert.equal(rig.modelRestarts, 1);
	} finally { await rig.stop(); }
});

test('the driver asks for the store ONCE and never again by itself: a store that is down is the keeper\'s job (3 restarts in 10 minutes, never while quitting)', async () => {
	const { makeRig } = await import('./support/firstrun-rig.mjs');
	const rig = await makeRig(); // no store started: nothing answers
	let asked = 0;
	const d = rig.driver({ startStore: async () => { asked++; } });

	try {
		for (let i = 0; i < 12; i++) await d.tick();
		assert.equal((await d.state()).screen, 'preparing');
		assert.equal(asked, 1);
	} finally { await rig.stop(); }
});

test('the store dies in the middle of a download: the app\'s keeper (limited, watching) brings it back, it comes back paused, and the download carries on to the end', async () => {
	const rig = await rigFor({ chatMiB: 10, summaryMiB: 1, pace: 15 });
	const { createServiceKeeper } = require('../store-keeper');
	const starts = [];
	const keeper = createServiceKeeper({
		label: 'chat store', log() {}, wanted: () => true,
		probe: async () => { try { await fetch(`${rig.storeUrl}/health`, { signal: AbortSignal.timeout(1000) }); return 'up'; } catch { return 'down'; } },
		start: async () => { starts.push(1); await rig.startStore(); }
	});
	const d = rig.driver();

	try {
		await d.state();
		await d.run('start');
		await rig.until(d, (s) => s.screen === 'progress' && s.data.doneBytes > 1024 * 1024);
		await rig.killStore();
		let sawPreparing = false;
		const end = Date.now() + 40000;
		let s;

		while (Date.now() < end) {
			await keeper.tick(); // what main.js's storeKeeper.watch() does every few seconds
			await d.tick();
			s = await d.state();
			if (s.screen === 'preparing') sawPreparing = true;
			if (s.data.step === 2 || s.screen === 'starting' || s.screen === 'ready') break;
			await new Promise((r) => setTimeout(r, 100));
		}
		assert.ok(sawPreparing, 'while it was down the page said it was getting ready');
		assert.equal(starts.length, 1, 'restarted once');
		assert.ok(s.data.step === 2 || ['starting', 'ready'].includes(s.screen), `ended on ${s.screen}`);
		assert.ok(fs.existsSync(path.join(rig.data, 'models', 'chat.gguf')));
	} finally { await rig.stop(); }
});

test('the page token never reaches the first-run page: not in any screen the driver answers with', async () => {
	const rig = await rigFor({ chatMiB: 2, summaryMiB: 1 });
	const d = rig.driver();

	try {
		const token = await rig.token();
		assert.ok(token.length > 20);
		const seen = [JSON.stringify(await d.state())];

		await d.run('chooseAnother');
		seen.push(JSON.stringify(await d.state()));
		await d.run('back');
		await d.run('start');
		for (let i = 0; i < 12; i++) { await d.tick(); seen.push(JSON.stringify(await d.state())); }
		await rig.until(d, (x) => x.screen === 'starting' || x.screen === 'ready', 30);
		seen.push(JSON.stringify(await d.state()), JSON.stringify(await d.run('pause')));
		for (const text of seen) assert.ok(!text.includes(token), 'a screen carries the page token');
		assert.ok(!rig.logs.join('\n').includes(token), 'the log carries the page token');
	} finally { await rig.stop(); }
});

test('a program that is not llama-server holds the model port: Try again says WHY (the screen carries the reason, the log has it) and nothing is killed', async () => {
	const rig = await rigFor({ chatMiB: 2, summaryMiB: 1 });
	const net = require('node:net');
	const { spawn } = require('node:child_process');
	const { createServicesController } = require('../services/controller');
	const port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
	const other = spawn('python3', ['-c', `import http.server\nhttp.server.HTTPServer(('127.0.0.1',${port}),http.server.BaseHTTPRequestHandler).serve_forever()`], { stdio: 'ignore' });
	const runSh = path.join(rig.tmp, 'run.sh');

	fs.writeFileSync(runSh, '#!/bin/bash\nexit 0\n', { mode: 0o755 });
	const panel = createServicesController({ runSh, logDir: rig.tmp, uiUrl: `http://127.0.0.1:${port}`, storeUrl: rig.storeUrl, configFile: path.join(rig.tmp, 'server.env'), docker: '/nonexistent' });
	const own = path.join(rig.tmp, 'mine.gguf');

	fs.writeFileSync(own, Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(4096)]));
	const d = rig.driver({
		modelTimeoutMs: 60000, pickFile: async () => own,
		startModel: async () => ({ ok: false, error: `Something else is answering on the chat model's port (${port}), so Margin did not start the model there.` }), // what main.js's keepModel answers for a port that answers but is not ok
		restartModel: () => panel.run('restart', { name: 'model', quiet: true }),
		modelHealth: async () => 'alive'
	});

	try {
		for (let i = 0; i < 40 && other.exitCode === null; i++) { if (await new Promise((res) => net.connect(port, '127.0.0.1').on('connect', function () { this.destroy(); res(true); }).on('error', () => res(false)))) break; await new Promise((r) => setTimeout(r, 100)); }
		await d.state();
		await d.run('chooseAnother');
		await d.run('pickFile');
		const first = await rig.until(d, (x) => x.screen === 'model-failed', 10);
		assert.match(first.data.reason, /Something else is answering/);
		await d.run('tryAgain');
		const second = await rig.until(d, (x) => x.screen === 'model-failed' && /not the chat model/.test(x.data.reason), 15);
		assert.match(second.data.reason, /left it alone/);
		assert.ok(rig.logs.some((l) => /not the chat model/.test(l)), 'the reason is in the log');
		assert.equal(other.exitCode, null, 'the other program is still running');
	} finally { other.kill('SIGKILL'); await rig.stop(); }
});
