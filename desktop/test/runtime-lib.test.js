// The bundled runtime (Python + llama-server inside Margin.app): how lib.js finds it and when it is NOT used.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { bundledRuntime, bundledPaths, checkSetup } = require('../lib');

function fakeFs(files) {
	const all = [...files];
	const dirs = new Set();

	for (const f of all) for (let d = path.dirname(f); d !== '/'; d = path.dirname(d)) dirs.add(d);

	return {
		existsSync: (p) => files.has(p) || dirs.has(p),
		// every file here is a regular file that starts with the GGUF magic, like a real model
		statSync: (p) => {
			if (files.has(p)) return { isFile: () => true, isDirectory: () => false };
			if (dirs.has(p)) return { isFile: () => false, isDirectory: () => true };
			throw new Error('ENOENT');
		},
		openSync: (p) => p,
		readSync: (fd, buf) => buf.write('GGUF', 0, 'latin1'),
		closeSync: () => {},
		readdirSync: (d) => {
			if (!dirs.has(d)) throw new Error('ENOENT');
			const names = new Set();

			for (const f of [...all, ...dirs]) if (path.dirname(f) === d) names.add(f);

			return [...names].map((full) => ({ name: path.basename(full), isDirectory: () => dirs.has(full) }));
		}
	};
}

const RT = '/App/Resources/margin/runtime';
const BUNDLE = [`${RT}/python/bin/python3`, `${RT}/llama/llama-server`];
const MODEL = '/h/.margin/models/m.gguf';

test('bundledRuntime: only a packaged app with a runtime folder, or an explicit MARGIN_RUNTIME', () => {
	const fsApi = fakeFs(new Set(BUNDLE));

	assert.equal(bundledRuntime({ env: {}, packaged: true, root: '/App/Resources/margin', fsApi }), RT);
	assert.equal(bundledRuntime({ env: {}, packaged: false, root: '/App/Resources/margin', fsApi }), null, 'a developer run never picks it up by itself');
	assert.equal(bundledRuntime({ env: {}, packaged: true, root: '/App/Resources/margin', fsApi: fakeFs(new Set()) }), null, 'a build made with --no-runtime has no runtime folder');
	assert.equal(bundledRuntime({ env: { MARGIN_RUNTIME: RT }, packaged: false, root: '/x', fsApi }), RT);
});

test('bundledRuntime: a packaged app ignores MARGIN_RUNTIME unless MARGIN_TEST=1 (an environment variable must not swap the programs it runs)', () => {
	const fsApi = fakeFs(new Set([...BUNDLE, '/evil/python/bin/python3']));
	const root = '/App/Resources/margin';

	assert.equal(bundledRuntime({ env: { MARGIN_RUNTIME: '/evil' }, packaged: true, root, fsApi }), RT, 'the real runtime inside the app wins');
	assert.equal(bundledRuntime({ env: { MARGIN_RUNTIME: '/evil' }, packaged: true, root, fsApi: fakeFs(new Set(['/evil/python/bin/python3'])) }), null, 'and with none inside the app, the variable is still not used');
	assert.equal(bundledRuntime({ env: { MARGIN_RUNTIME: '/evil', MARGIN_TEST: '1' }, packaged: true, root, fsApi }), '/evil', 'a test run may point at its own folder');
	assert.equal(bundledRuntime({ env: { MARGIN_RUNTIME: '/evil' }, packaged: false, root, fsApi }), '/evil', 'a developer run keeps it');
});

test('bundledPaths names the same files run.sh looks for', () => {
	assert.deepEqual(bundledPaths(RT), { python: `${RT}/python/bin/python3`, llama: `${RT}/llama/llama-server` });
	assert.deepEqual(bundledPaths(null), { python: null, llama: null });
});

test('checkSetup: the packaged app (the bundle is there) reports ONLY the model: nothing to install by hand', () => {
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT }, fakeFs(new Set([...BUNDLE, MODEL])));

	assert.equal(r.ok, true);
	assert.deepEqual(r.items.map((i) => i.id), ['model']);
	// a bundle whose programs are missing or cannot run is not a "missing program" page either: the app checks them itself (startup.js)
	assert.deepEqual(checkSetup({ HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT }, fakeFs(new Set([`${RT}/x`]))).items.map((i) => i.id), ['model']);
});

test('checkSetup: the bundle does not hide a missing model', () => {
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT }, fakeFs(new Set(BUNDLE)));

	assert.deepEqual(r.items.filter((i) => !i.ok).map((i) => i.id), ['model']);
});

test('checkSetup: without the bundle nothing changes (a run from a clone still lists all three)', () => {
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin' }, fakeFs(new Set()));

	assert.deepEqual(r.items.map((i) => [i.id, i.ok]), [['llama-server', false], ['model', false], ['uv', false]]);
});

test("checkSetup: with the bundle, the user's own model still wins", () => {
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT }, fakeFs(new Set([...BUNDLE, MODEL, '/h/.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf'])));

	assert.match(r.items[0].found, /Qwen4-35B/);
});
