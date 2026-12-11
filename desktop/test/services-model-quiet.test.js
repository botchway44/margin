'use strict';
// C-90 step 3 (review round 2): restarting the model for first run must NOT move the window (no loading screen, no waiting-for-the-model reload),
// and the control panel never stops a program on the model port that is not llama-server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { createServicesController, fromPage } = require('../services/controller');

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

async function rig() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'services-quiet-'));
	const runSh = path.join(dir, 'run.sh');

	fs.writeFileSync(runSh, '#!/bin/bash\necho "$ONLY" >> "$(dirname "$0")/starts.log"\n', { mode: 0o755 });
	const calls = [];
	const port = await freePort();
	const c = createServicesController({ runSh, logDir: dir, uiUrl: `http://127.0.0.1:${port}`, storeUrl: 'http://127.0.0.1:1', configFile: path.join(dir, 'server.env'), docker: '/nonexistent', onModelGone: (a) => calls.push(`gone:${a}`), onModelBack: () => calls.push('back') });

	return { dir, c, calls, port, starts: () => (fs.existsSync(path.join(dir, 'starts.log')) ? fs.readFileSync(path.join(dir, 'starts.log'), 'utf8').split('\n').filter(Boolean) : []) };
}

test('a normal restart of the model moves the window (loading screen, then waits for the model)', async () => {
	const r = await rig();
	const answer = await r.c.run('restart', { name: 'model' });

	assert.equal(answer.ok, true);
	assert.deepEqual(r.calls, ['gone:restart', 'back']);
	fs.rmSync(r.dir, { recursive: true, force: true });
});

test('a quiet restart (first run) starts ONLY=model and never touches the window hooks', async () => {
	const r = await rig();
	const answer = await r.c.run('restart', { name: 'model', quiet: true });

	assert.equal(answer.ok, true);
	assert.deepEqual(r.calls, []);
	await new Promise((res) => setTimeout(res, 400));
	assert.deepEqual(r.starts(), ['model']);
	assert.deepEqual(await r.c.startPart('model', true).then(() => r.calls), [], 'the keeper-style start can be quiet too');
	fs.rmSync(r.dir, { recursive: true, force: true });
});

test('stopping the model never kills a program on its port that is not llama-server', async () => {
	const r = await rig();
	const other = spawn('python3', ['-c', `import http.server,sys\nhttp.server.HTTPServer(('127.0.0.1',${r.port}),http.server.BaseHTTPRequestHandler).serve_forever()`], { stdio: 'ignore' });

	try {
		for (let i = 0; i < 40; i++) { if (await new Promise((res) => net.connect(r.port, '127.0.0.1').on('connect', function () { this.destroy(); res(true); }).on('error', () => res(false)))) break; await new Promise((res) => setTimeout(res, 100)); }
		const answer = await r.c.run('restart', { name: 'model', quiet: true });

		assert.equal(answer.ok, false);
		assert.match(answer.error, /not the chat model/);
		assert.equal(other.exitCode, null, 'the other program is still running');
		assert.deepEqual(r.starts(), [], 'nothing was started either');
	} finally { other.kill('SIGKILL'); fs.rmSync(r.dir, { recursive: true, force: true }); }
});

test('the chat page cannot ask for a quiet restart: only the app\'s own code can', () => {
	assert.deepEqual(fromPage({ name: 'model', quiet: true }), { name: 'model' });
	assert.deepEqual(fromPage(undefined), {});
});
