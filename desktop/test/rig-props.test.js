// The rig's canned /props (test/support/props.mjs) must keep the shape the real llama-server answers in router mode: a mock that drifts
// (a missing key, a changed type) lets a spec pass on a shape the app never sees. Offline: the key set is pinned. With llama-server on the
// PATH: a throwaway router (no models) is started on a free port and its real /props must have the same keys and value types.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const KEYS = ['build_info', 'cors_proxy_enabled', 'default_generation_settings', 'max_instances', 'model_alias', 'model_path', 'models_autoload', 'role', 'ui_agent', 'ui_settings'];
const shape = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k] === null ? 'null' : typeof o[k]]));
const free = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

test('the rig /props has exactly the router-mode keys, as a router and with no context window', async () => {
	const { ROUTER_PROPS } = await import('./support/props.mjs');
	assert.deepEqual(Object.keys(ROUTER_PROPS).sort(), KEYS);
	assert.equal(ROUTER_PROPS.role, 'router');
	assert.equal(ROUTER_PROPS.default_generation_settings.n_ctx, 0);
	assert.deepEqual(Object.keys(ROUTER_PROPS.default_generation_settings).sort(), ['n_ctx', 'params']);
});

test('the rig /props matches a real llama-server in router mode (skipped when llama-server is not installed)', async (t) => {
	if (spawnSync('llama-server', ['--version']).error) return t.skip('llama-server is not installed');
	const { ROUTER_PROPS } = await import('./support/props.mjs');
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-props-'));
	fs.mkdirSync(path.join(tmp, 'models'));
	const port = await free();
	const kid = spawn('llama-server', ['--models-dir', path.join(tmp, 'models'), '--port', String(port), '--tools', 'read_file'], { stdio: 'ignore' });
	try {
		let real = null;
		for (let i = 0; i < 80 && !real; i++) {
			try { real = await (await fetch(`http://127.0.0.1:${port}/props`, { signal: AbortSignal.timeout(1500) })).json(); } catch { await new Promise((r) => setTimeout(r, 250)); }
		}
		assert.ok(real, 'the throwaway llama-server answered /props');
		assert.deepEqual(shape(ROUTER_PROPS), shape(real));
		assert.deepEqual(shape(ROUTER_PROPS.default_generation_settings), shape(real.default_generation_settings));
	} finally {
		kid.kill('SIGTERM');
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});
