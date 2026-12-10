// run.sh with and without the bundled runtime. Fake programs log how they were called; a temp HOME and temp data
// folder; ports 18123/18124 only (never the real :8123/:8124, never ~/.margin).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '../..');

function fakeProgram(file, log, body = '') {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `#!/bin/bash\n${body}\necho "$0 $* PYTHONPATH=\${PYTHONPATH:-}" >> "${log}"\n`);
	fs.chmodSync(file, 0o755);
}

// a fake python3: answers datadir.py --print like the real one (the data folder), logs everything else
const FAKE_PY = (data) => `case "$*" in *--print*) echo "${data}"; exit 0;; *--store-port*) exit 0;; esac`;

function setup() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-runsh-'));
	const home = path.join(root, 'home');
	const data = path.join(root, 'data');
	const rt = path.join(root, 'runtime');
	const log = path.join(root, 'calls.log');

	fs.mkdirSync(path.join(data, 'models'), { recursive: true });
	fs.mkdirSync(home, { recursive: true });
	fs.writeFileSync(log, '');
	fs.writeFileSync(path.join(data, 'models', 'test.gguf'), 'x');
	// a copy of the app folder: the real run.sh, store and scripts, plus an empty built UI (the real one is not built here)
	const app = path.join(root, 'app');

	fs.mkdirSync(path.join(app, 'ui/apps/chat/dist'), { recursive: true });
	// run.sh puts the maker's Homebrew folders first on PATH; on a Mac that has llama-server there it would hide every case below,
	// so the copy drops those two folders from that one line. Nothing else in the script is changed.
	const script = fs.readFileSync(path.join(REPO, 'run.sh'), 'utf8').replace(/^export PATH=.*$/m, 'export PATH="$HOME/.local/bin:$PATH"');

	assert.ok(script.includes('export PATH="$HOME/.local/bin:$PATH"'));
	fs.writeFileSync(path.join(app, 'run.sh'), script);
	fs.symlinkSync(path.join(REPO, 'store'), path.join(app, 'store'));
	fs.symlinkSync(path.join(REPO, 'scripts'), path.join(app, 'scripts'));

	return { app, root, home, data, rt, log, calls: () => fs.readFileSync(log, 'utf8') };
}

// run.sh wants uv or a bundled Python even for ONLY=model; give these cases a harmless uv
function withUv(t) {
	fakeProgram(path.join(t.home, '.local/bin/uv'), path.join(t.root, 'uv.log'));
}

function run(t, only, extraEnv = {}) {
	if (only === 'model') withUv(t);

	return spawnSync('bash', [path.join(t.app, 'run.sh')], {
		encoding: 'utf8',
		timeout: 60000,
		env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: t.home, MARGIN_DATA_DIR: t.data, ONLY: only, PORT: '18123', STORE_PORT: '18124', SUMMARIZER: '0', TOOLS: 'none', ...extraEnv }
	});
}

test('model: with no llama-server of his own, the bundled one runs', () => {
	const t = setup();

	fakeProgram(path.join(t.rt, 'llama/llama-server'), t.log);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.rt}/llama/llama-server -m ${t.data}/models/test.gguf`), t.calls());
});

test("model: his own build in ~/.local wins over the bundled one, and his model is still the one used", () => {
	const t = setup();

	fakeProgram(path.join(t.rt, 'llama/llama-server'), t.log);
	fakeProgram(path.join(t.home, '.local/share/llama.cpp/bin/llama-server'), t.log);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.home}/.local/share/llama.cpp/bin/llama-server -m ${t.data}/models/test.gguf`), t.calls());
	assert.ok(!t.calls().includes(t.rt), 'the bundled llama-server must not run');
});

test('model: a llama-server on the PATH wins over the bundled one', () => {
	const t = setup();

	fakeProgram(path.join(t.rt, 'llama/llama-server'), t.log);
	fakeProgram(path.join(t.root, 'bin/llama-server'), t.log);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt, PATH: `${t.root}/bin:/usr/bin:/bin:/usr/sbin:/sbin` });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.root}/bin/llama-server`), t.calls());
	assert.ok(!t.calls().includes(t.rt));
});

test('model: LLAMA_SERVER and MODEL set by the user are never overridden', () => {
	const t = setup();
	const mine = path.join(t.root, 'mine.gguf');

	fs.writeFileSync(mine, 'x');
	fakeProgram(path.join(t.rt, 'llama/llama-server'), t.log);
	fakeProgram(path.join(t.root, 'my-server'), t.log);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt, LLAMA_SERVER: path.join(t.root, 'my-server'), MODEL: mine });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.root}/my-server -m ${mine}`), t.calls());
});

test('model: the legacy LM Studio model of an existing install is still chosen over the data folder', () => {
	const t = setup();
	const legacy = path.join(t.home, '.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf');

	fs.mkdirSync(path.dirname(legacy), { recursive: true });
	fs.writeFileSync(legacy, 'x');
	fakeProgram(path.join(t.rt, 'llama/llama-server'), t.log);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`-m ${legacy}`), t.calls());
});

test('model: without a runtime and without his own server it still fails the old way (not silently)', () => {
	const t = setup();
	const r = run(t, 'model');

	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /llama-server not found/);
});

test('store: with the bundled Python the store runs from source, without uv', () => {
	const t = setup();

	fakeProgram(path.join(t.rt, 'python/bin/python3'), t.log, FAKE_PY(t.data));
	fakeProgram(path.join(t.home, '.local/bin/uv'), t.log); // a uv on the PATH must not be used
	const r = run(t, 'store', { MARGIN_RUNTIME: t.rt });

	assert.equal(r.status, 0, r.stderr);
	assert.match(t.calls(), new RegExp(`${t.rt}/python/bin/python3 -s -c from chatstore.server import main; main\\(\\) --port 18124`), t.calls());
	assert.ok(t.calls().includes('PYTHONPATH='), t.calls());
	assert.ok(!t.calls().includes('/uv '), 'uv must not run when the bundled Python is there');
});

test('store: without a runtime run.sh keeps using uv exactly as before', () => {
	const t = setup();

	fakeProgram(path.join(t.home, '.local/bin/uv'), t.log);
	fakeProgram(path.join(t.home, '.local/bin/python3'), t.log, FAKE_PY(t.data));
	const r = run(t, 'store');

	assert.equal(r.status, 0, r.stderr);
	assert.match(t.calls(), /\/uv run -q chatstore --port 18124/, t.calls());
	assert.ok(!t.calls().includes('chatstore.server'), 'no bundled Python path without a runtime');
});
