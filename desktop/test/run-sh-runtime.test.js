// run.sh with and without the bundled runtime. Fake programs log how they were called; a temp HOME and temp data
// folder; ports 18123/18124 only (never the real :8123/:8124, never ~/.margin).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '../..');
const BASE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

function fakeProgram(file, log, body = '') {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `#!/bin/bash\n${body}\necho "$0 $* PYTHONPATH=\${PYTHONPATH:-}" >> "${log}"\n`);
	fs.chmodSync(file, 0o755);
}

// a fake python3: answers datadir.py --print like the real one (the data folder), logs everything else
const FAKE_PY = (data, log) => `echo "$0 $*" >> "${log}"\necho "$0 $* BYTECODE=\${PYTHONDONTWRITEBYTECODE:-unset}" >> "${log}.bytecode"\ncase "$*" in *--print*) echo "${data}"; exit 0;; *--store-port*) exit 0;; esac`;

function setup(c) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-runsh-'));
	const home = path.join(root, 'home');
	const data = path.join(root, 'data');
	const rt = path.join(root, 'runtime');
	const log = path.join(root, 'calls.log');

	c.after(() => fs.rmSync(root, { recursive: true, force: true }));
	fs.mkdirSync(path.join(data, 'models'), { recursive: true });
	fs.mkdirSync(home, { recursive: true });
	fs.writeFileSync(log, '');
	fs.writeFileSync(path.join(root, 'shims.log'), '');
	fs.writeFileSync(path.join(data, 'models', 'test.gguf'), 'GGUF');
	// a copy of the app folder: the real run.sh, store and scripts, plus an empty built UI (the real one is not built here).
	// run.sh puts the maker's Homebrew folders first on PATH; on a Mac that has llama-server there it would hide every case
	// below, so the copy drops those two folders from that one line. Nothing else in the script is changed.
	const app = path.join(root, 'app');
	const script = fs.readFileSync(path.join(REPO, 'run.sh'), 'utf8').replace(/^export PATH=.*$/m, 'export PATH="$HOME/.local/bin:$PATH"');

	assert.ok(script.includes('export PATH="$HOME/.local/bin:$PATH"'));
	fs.mkdirSync(path.join(app, 'ui/apps/chat/dist'), { recursive: true });
	fs.writeFileSync(path.join(app, 'run.sh'), script);
	fs.symlinkSync(path.join(REPO, 'store'), path.join(app, 'store'));
	fs.symlinkSync(path.join(REPO, 'scripts'), path.join(app, 'scripts'));

	return { app, root, home, data, rt, log, calls: () => fs.readFileSync(log, 'utf8'), shimCalls: () => fs.readFileSync(path.join(root, 'shims.log'), 'utf8') };
}

// The bundled runtime: a fake Python and llama-server. python3 and uv SHIMS go first on the PATH and exit 99: if run.sh
// ever calls a bare python3 or uv while the bundle is there, the shim logs it and the case fails (Apple's /usr/bin/python3
// stub would otherwise answer quietly).
function bundle(t) {
	fakeProgram(path.join(t.rt, 'python/bin/python3'), t.log, FAKE_PY(t.data, t.log));
	fakeProgram(path.join(t.rt, 'llama/llama-server'), t.log);
	for (const name of ['python3', 'uv']) {
		const file = path.join(t.root, 'shims', name);

		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, `#!/bin/bash\necho "${name} $*" >> "${path.join(t.root, 'shims.log')}"\nexit 99\n`, { mode: 0o755 });
	}

	return path.join(t.root, 'shims');
}

function run(t, only, extraEnv = {}, pathFirst = '') {
	if (only === 'model' && !extraEnv.MARGIN_RUNTIME) fakeProgram(path.join(t.home, '.local/bin/uv'), path.join(t.root, 'uv.log')); // run.sh wants uv or a bundled Python even for ONLY=model
	const shimDir = extraEnv.MARGIN_RUNTIME ? path.join(t.root, 'shims') : '';

	return spawnSync('bash', [path.join(t.app, 'run.sh')], {
		encoding: 'utf8',
		timeout: 60000,
		env: { PATH: [shimDir, pathFirst, BASE_PATH].filter(Boolean).join(':'), HOME: t.home, MARGIN_DATA_DIR: t.data, ONLY: only, PORT: '18123', STORE_PORT: '18124', SUMMARIZER: '0', TOOLS: 'none', ...extraEnv }
	});
}

function noShimCalls(t) {
	assert.equal(t.shimCalls(), '', 'a bare python3 or uv was called although the bundled Python is there');
}

test('model: with no llama-server of his own, the bundled one runs, on the bundled Python', (c) => {
	const t = setup(c);

	bundle(t);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.rt}/llama/llama-server -m ${t.data}/models/test.gguf`), t.calls());
	assert.ok(t.calls().includes(`${t.rt}/python/bin/python3`), 'datadir.py must run on the bundled Python');
	noShimCalls(t);
});

test("model: his own build in ~/.local wins over the bundled one, and his model is still the one used", (c) => {
	const t = setup(c);

	bundle(t);
	fakeProgram(path.join(t.home, '.local/share/llama.cpp/bin/llama-server'), t.log);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.home}/.local/share/llama.cpp/bin/llama-server -m ${t.data}/models/test.gguf`), t.calls());
	assert.ok(!t.calls().includes(`${t.rt}/llama/llama-server`), 'the bundled llama-server must not run');
	noShimCalls(t);
});

test('model: a llama-server on the PATH wins over the bundled one', (c) => {
	const t = setup(c);

	bundle(t);
	fakeProgram(path.join(t.root, 'bin/llama-server'), t.log);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt }, `${t.root}/bin`);

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.root}/bin/llama-server`), t.calls());
	assert.ok(!t.calls().includes(`${t.rt}/llama/llama-server`));
	noShimCalls(t);
});

test('model: LLAMA_SERVER and MODEL set by the user are never overridden', (c) => {
	const t = setup(c);
	const mine = path.join(t.root, 'mine.gguf');

	fs.writeFileSync(mine, 'x');
	bundle(t);
	fakeProgram(path.join(t.root, 'my-server'), t.log);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt, LLAMA_SERVER: path.join(t.root, 'my-server'), MODEL: mine });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.root}/my-server -m ${mine}`), t.calls());
	noShimCalls(t);
});

test('model: the legacy LM Studio model of an existing install is still chosen over the data folder', (c) => {
	const t = setup(c);
	const legacy = path.join(t.home, '.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf');

	fs.mkdirSync(path.dirname(legacy), { recursive: true });
	fs.writeFileSync(legacy, 'x');
	bundle(t);
	const r = run(t, 'model', { MARGIN_RUNTIME: t.rt });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`-m ${legacy}`), t.calls());
	noShimCalls(t);
});

test('model: without a runtime and without his own server it still fails the old way (not silently)', (c) => {
	const t = setup(c);
	const r = run(t, 'model');

	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /llama-server not found/);
});

test('store: with the bundled Python the store runs from source (PYTHONPATH is the app store/src), without uv', (c) => {
	const t = setup(c);

	bundle(t);
	fakeProgram(path.join(t.home, '.local/bin/uv'), t.log); // a uv in ~/.local/bin must not be used either
	const r = run(t, 'store', { MARGIN_RUNTIME: t.rt });

	assert.equal(r.status, 0, r.stderr);
	assert.ok(t.calls().includes(`${t.rt}/python/bin/python3 -s -c from chatstore.server import main; main() --port 18124 `), t.calls());
	assert.ok(t.calls().includes(` PYTHONPATH=${t.app}/store/src\n`) || t.calls().includes(`PYTHONPATH=${t.app}/store/src`), t.calls());
	assert.ok(!/\/uv /.test(t.calls()), 'uv must not run when the bundled Python is there');
	noShimCalls(t);
});

test('store: without a runtime run.sh keeps using uv exactly as before', (c) => {
	const t = setup(c);

	fakeProgram(path.join(t.home, '.local/bin/uv'), t.log);
	fakeProgram(path.join(t.home, '.local/bin/python3'), t.log, FAKE_PY(t.data, t.log));
	const r = run(t, 'store');

	assert.equal(r.status, 0, r.stderr);
	assert.match(t.calls(), /\/uv run -q chatstore --port 18124/, t.calls());
	assert.ok(!t.calls().includes('chatstore.server'), 'no bundled Python path without a runtime');
});

test('run.sh names python3 and uv in one place each: the default and the old store command', () => {
	// The data-folder move (datadir.py, run.sh before the model starts) only runs on the real ports, which no test may use,
	// so this reads the script: every python call must go through $PY, and the only other python3 words are its default and the bundled path.
	const code = fs.readFileSync(path.join(REPO, 'run.sh'), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
	const rest = code.replace('PY="${BUNDLED_PY:-python3}"', '').replaceAll('"$MARGIN_RUNTIME/python/bin/python3"', '');

	assert.ok(!/\bpython3\b/.test(rest), `a bare python3 is called in run.sh: ${(rest.match(/.*\bpython3\b.*/) || [''])[0]}`);
	assert.equal((code.match(/"\$PY"(?: -s)? "\$DATADIR_PY"/g) || []).length, 2, 'both datadir.py calls (the move and --print) must use $PY');
	assert.equal((rest.match(/\buv run\b/g) || []).length, 1);
});

// C-313: the bundled Python must never write __pycache__ into the signed app (it broke `codesign --verify --deep --strict` after a launch).
// Every call of the bundled Python (datadir.py, the store, the llama-server profile) must see PYTHONDONTWRITEBYTECODE=1.
test('C-313: every call of the bundled Python runs with PYTHONDONTWRITEBYTECODE=1', (c) => {
	const t = setup(c);

	bundle(t);
	for (const only of ['model', 'store']) {
		const r = run(t, only, { MARGIN_RUNTIME: t.rt });

		assert.equal(r.status, 0, r.stderr);
	}
	const calls = fs.readFileSync(`${t.log}.bytecode`, 'utf8').split('\n').filter(Boolean);

	assert.ok(calls.length >= 3, `expected datadir.py (twice) and the store: ${calls.join(' | ')}`);
	assert.ok(calls.some((l) => l.includes('chatstore.server')), 'the store call was not seen');
	for (const l of calls) assert.ok(l.endsWith('BYTECODE=1'), `bundled Python ran without PYTHONDONTWRITEBYTECODE=1: ${l}`);
});
