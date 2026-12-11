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

test('bundledPaths names the same files run.sh looks for', () => {
	assert.deepEqual(bundledPaths(RT), { python: `${RT}/python/bin/python3`, llama: `${RT}/llama/llama-server` });
	assert.deepEqual(bundledPaths(null), { python: null, llama: null });
});

test('checkSetup: a clean Mac with the bundle needs only a model', () => {
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT }, fakeFs(new Set([...BUNDLE, MODEL])));

	assert.equal(r.ok, true);
	assert.equal(r.items.find((i) => i.id === 'llama-server').found, `${RT}/llama/llama-server`);
});

test('checkSetup: the bundle does not hide a missing model', () => {
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT }, fakeFs(new Set(BUNDLE)));

	assert.deepEqual(r.items.filter((i) => !i.ok).map((i) => i.id), ['model']);
});

test('checkSetup: without the bundle nothing changes (all three still missing)', () => {
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin' }, fakeFs(new Set()));

	assert.deepEqual(r.items.map((i) => [i.id, i.ok]), [['llama-server', false], ['model', false], ['uv', false]]);
	// MARGIN_RUNTIME pointing at an empty folder is not a bundle either
	const r2 = checkSetup({ HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT }, fakeFs(new Set([`${RT}/x`])));

	assert.deepEqual(r2.items.map((i) => i.ok), [false, false, false]);
});

test("checkSetup: the user's own llama-server and model win over the bundle", () => {
	const own = '/h/.local/share/llama.cpp/bin/llama-server';
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT }, fakeFs(new Set([...BUNDLE, own, MODEL, '/h/.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf'])));

	assert.equal(r.items.find((i) => i.id === 'llama-server').found, own);
	assert.match(r.items.find((i) => i.id === 'model').found, /Qwen4-35B/);
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', MARGIN_RUNTIME: RT }, fakeFs(new Set([...BUNDLE, '/p/llama-server']))).items[0].found, '/p/llama-server');
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', MARGIN_RUNTIME: RT, LLAMA_SERVER: '/mine/ls' }, fakeFs(new Set([...BUNDLE, '/mine/ls']))).items[0].found, '/mine/ls');
	// a LLAMA_SERVER that does not exist is reported missing, never silently replaced by the bundle
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', MARGIN_RUNTIME: RT, LLAMA_SERVER: '/mine/gone' }, fakeFs(new Set(BUNDLE))).items[0].ok, false);
});

test('checkSetup: a MARGIN_PYTHON or bundled file that cannot run does not count (run.sh tests -x)', () => {
	const files = new Set([...BUNDLE, MODEL]);
	const noExec = (blocked) => ({ ...fakeFs(files), accessSync: (f) => { if (blocked.includes(f)) throw new Error('EACCES'); } });
	const env = { HOME: '/h', PATH: '/usr/bin', MARGIN_RUNTIME: RT };

	assert.equal(checkSetup(env, noExec([])).ok, true);
	assert.equal(checkSetup(env, noExec([`${RT}/python/bin/python3`])).items.find((i) => i.id === 'uv').ok, false);
	assert.equal(checkSetup(env, noExec([`${RT}/llama/llama-server`])).items.find((i) => i.id === 'llama-server').ok, false);
	assert.equal(checkSetup({ ...env, MARGIN_PYTHON: '/mine/py' }, { ...noExec(['/mine/py']), existsSync: (p) => p === '/mine/py' || fakeFs(files).existsSync(p) }).items.find((i) => i.id === 'uv').found, `${RT}/python/bin/python3`);
});
