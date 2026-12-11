const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sourceBuildId, decideBuild, verifiedStorePids, verifiedModelPids, lsofPath, restartFailureText, STORE_SRC, staleDialogOptions } = require('../stale');

test('the build id matches the one the store computes for the same source', () => {
	const buildid = path.join(STORE_SRC(path.resolve(__dirname, '..', '..')), 'buildid.py');
	const py = `import importlib.util,sys;s=importlib.util.spec_from_file_location('b',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);from pathlib import Path;print(m.source_build_id(Path(sys.argv[2])))`;
	const root = STORE_SRC(path.resolve(__dirname, '..', '..'));
	const fromPython = execFileSync('python3', ['-c', py, buildid, root]).toString().trim();

	assert.equal(sourceBuildId(root), fromPython);
	assert.match(fromPython, /^[0-9a-f]{12}$/);
});

test('the id ignores non-source files and moves with any source change', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bid-'));

	fs.writeFileSync(path.join(dir, 'a.py'), 'x = 1\n');
	fs.mkdirSync(path.join(dir, '__pycache__'));
	fs.writeFileSync(path.join(dir, '__pycache__', 'a.py'), 'junk');
	const first = sourceBuildId(dir);

	fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
	assert.equal(sourceBuildId(dir), first);
	fs.writeFileSync(path.join(dir, 'a.py'), 'x = 2\n');
	assert.notEqual(sourceBuildId(dir), first);
	fs.rmSync(dir, { recursive: true });
});

test('decideBuild: same is ok, different or missing is stale, no answer is down, unknown expectation is ok', () => {
	assert.equal(decideBuild('abc', { ok: true, build: 'abc' }), 'ok');
	assert.equal(decideBuild('abc', { ok: true, build: 'old' }), 'stale');
	assert.equal(decideBuild('abc', { ok: true }), 'stale'); // a store from before build ids existed
	assert.equal(decideBuild('abc', null), 'down');
	assert.equal(decideBuild(null, { ok: true, build: 'x' }), 'ok'); // cannot compare: never nag
});

test('verifiedStorePids keeps only the chat store on that port, never another program', async () => {
	const commands = {
		11: '/x/.venv/bin/python /x/.venv/bin/chatstore --port 8124 --allow-origin http://127.0.0.1:8123',
		22: '/opt/homebrew/bin/llama-server -m model.gguf --port 8124',
		33: '/x/.venv/bin/python /x/.venv/bin/chatstore --port 9999'
	};
	const out = await verifiedStorePids(8124, { pidsOn: async () => [11, 22, 33], commandOf: async (pid) => commands[pid] });

	assert.deepEqual(out.ok, [11]);
	assert.deepEqual(out.foreign.sort(), [22, 33]);
});

test('restartFailureText says why and how to do it by hand', () => {
	const text = restartFailureText('port 8124 is held by something that is not the chat store');

	assert.match(text, /port 8124 is held/);
	assert.match(text, /\.\/run\.sh/);
	assert.doesNotMatch(text, /bad request/i);
});

test('the stale-service dialog: plain words, two short sentences, Restart is the default, Escape is Not now', () => {
	const o = staleDialogOptions();

	assert.deepEqual(o.buttons, ['Restart', 'Not now']);
	assert.equal(o.buttons[o.defaultId], 'Restart');
	assert.equal(o.buttons[o.cancelId], 'Not now');
	assert.match(o.message, /older than this app/);
	assert.equal(o.detail.split(/(?<=\.|;)\s/).length <= 2 || o.detail.split('. ').length <= 2, true);
	assert.match(o.detail, /chats are kept/);
	assert.ok(o.detail.length < 180);
});

test('verifiedModelPids keeps only llama-server on that port, never another program', async () => {
	const commands = {
		11: '/opt/homebrew/bin/llama-server -m /d/models/x.gguf --port 8123',
		22: '/x/.venv/bin/python /x/.venv/bin/chatstore --port 8123',
		33: '/usr/bin/python3 -m http.server 8123',
		44: '/Applications/Margin.app/Contents/Resources/margin/runtime/llama/llama-server --port 8123'
	};
	const out = await verifiedModelPids(8123, { pidsOn: async () => [11, 22, 33, 44], commandOf: async (pid) => commands[pid] });

	assert.deepEqual(out.ok, [11, 44]);
	assert.deepEqual(out.foreign.sort(), [22, 33]);
});

test('lsof is called by its full path when it is there (a Finder launch has no /usr/sbin on PATH), else by name', () => {
	assert.equal(lsofPath(() => true), '/usr/sbin/lsof');
	assert.equal(lsofPath(() => false), 'lsof');
});
