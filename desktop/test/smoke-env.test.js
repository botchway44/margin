'use strict';
// C-90 step 6 review fix: the packaged smoke test starts the app with its own ports. Before, the store port was not passed, so run.sh used
// the default 8124 (a running Margin's port) and, on a clean Mac, left a store nobody stopped. And --skip-runtime could never pass: PATH had no uv.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const load = () => import(path.join(__dirname, '..', 'scripts', 'smoke-env.mjs'));

test('the smoke test gives the app its own model and store ports, never the defaults', async () => {
	const { smokeEnv, MODEL_PORT, STORE_PORT } = await load();
	const env = smokeEnv({ home: '/h', data: '/d', skipRuntime: false, which: () => null });

	assert.equal(env.PORT, String(MODEL_PORT));
	assert.equal(env.STORE_PORT, String(STORE_PORT));
	assert.equal(env.LLAMA_UI_URL, `http://127.0.0.1:${MODEL_PORT}`);
	assert.equal(env.LLAMA_STORE_URL, `http://127.0.0.1:${STORE_PORT}`);
	assert.notEqual(env.PORT, '8123');
	assert.notEqual(env.STORE_PORT, '8124');
});

test('the ports are outside 18123-18144 and 18163/18164 and 18723/18724, which other suites use', async () => {
	const { MODEL_PORT, STORE_PORT } = await load();

	for (const p of [MODEL_PORT, STORE_PORT]) assert.ok(!(p >= 18123 && p <= 18144) && ![18163, 18164, 18723, 18724].includes(p), `port ${p}`);
});

test('a normal run has the plain PATH (the app brings its own Python); --skip-runtime adds where this Mac keeps uv and python3', async () => {
	const { smokeEnv } = await load();
	const which = (name) => ({ uv: '/opt/x/bin/uv', python3: '/opt/y/bin/python3' })[name] || null;

	assert.equal(smokeEnv({ home: '/h', data: '/d', skipRuntime: false, which }).PATH, '/usr/bin:/bin');
	const skip = smokeEnv({ home: '/h', data: '/d', skipRuntime: true, which }).PATH.split(':');

	assert.ok(skip.includes('/opt/x/bin') && skip.includes('/opt/y/bin'), skip.join(':'));
	assert.ok(skip.includes('/usr/bin') && skip.includes('/bin'));
});

test('throwaway data only: the temp HOME and data folder, test mode on', async () => {
	const { smokeEnv } = await load();
	const env = smokeEnv({ home: '/h', data: '/d', skipRuntime: false, which: () => null });

	assert.equal(env.HOME, '/h');
	assert.equal(env.MARGIN_DATA_DIR, '/d');
	assert.equal(env.MARGIN_TEST, '1');
});
