// The pins for the bundled runtime, and the staging script's refusal to use anything that does not match them.
// No network: the dry run prints and exits; the mismatch case uses an unreachable address.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { load, validate, get } = require('../scripts/runtime-pins');

const SCRIPTS = path.resolve(__dirname, '../scripts');
const sh = (args, env = {}) => spawnSync('bash', args, { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: os.tmpdir(), ...env } });

test('the shipped pins are complete: https, 64-digit sha256, sizes, licenses, arm64', () => {
	const pins = validate(load());

	for (const k of ['python', 'llama']) {
		assert.match(pins[k].url, /^https:\/\/github\.com\//);
		assert.match(pins[k].sha256, /^[0-9a-f]{64}$/);
	}
	assert.equal(pins.python.license, 'PSF-2.0');
	assert.equal(pins.llama.license, 'MIT');
});

test('every flag run.sh passes to llama-server is in requiredFlags', () => {
	const run = fs.readFileSync(path.resolve(__dirname, '../../run.sh'), 'utf8');
	const flags = get(load(), 'llama.requiredFlags');

	for (const f of ['--tools', '--spec-type', '--spec-draft-model', '--spec-draft-n-max', '--no-reasoning-preserve', '--slot-save-path', '--cache-ram', '-cms', '--cache-type-k', '--cache-type-v', '--mmproj', '--path']) {
		assert.ok(run.includes(f), `run.sh no longer passes ${f}: remove it from the pins`);
		assert.ok(flags.includes(f), `${f} is passed by run.sh but not checked at staging`);
	}
});

test('validate refuses a pin it could not trust', () => {
	const good = load();
	const bad = (mut) => { const p = structuredClone(good); mut(p); return () => validate(p); };

	assert.throws(bad((p) => { p.python.url = 'http://example.com/x.tar.gz'; }), /https/);
	assert.throws(bad((p) => { p.llama.sha256 = 'abc'; }), /64 hex/);
	assert.throws(bad((p) => { delete p.llama.bytes; }), /bytes/);
	assert.throws(bad((p) => { p.arch = 'x64'; }), /arm64/);
});

test('stage-release --dry-run prints what it would fetch and writes nothing', () => {
	const stage = path.resolve(__dirname, '../build/stage');
	const before = fs.existsSync(stage);
	const r = sh([path.join(SCRIPTS, 'stage-release.sh'), '--dry-run']);

	assert.equal(r.status, 0, r.stderr);
	const pins = load();

	for (const k of ['python', 'llama']) {
		assert.ok(r.stdout.includes(pins[k].url), `${k} url missing from the dry run`);
		assert.ok(r.stdout.includes(pins[k].sha256));
	}
	assert.match(r.stdout, /would check llama-server --help lists: --tools/);
	assert.equal(fs.existsSync(stage), before, 'a dry run must not create or remove the stage folder');
	assert.match(sh([path.join(SCRIPTS, 'stage-release.sh'), '--dry-run', '--no-runtime']).stdout, /would skip the bundled runtime/);
});

test('a cached file with the wrong sha256 is thrown away, never unpacked', { skip: process.platform !== 'darwin' || process.arch !== 'arm64' }, () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-pins-'));
	const pins = load();

	pins.python.url = 'https://127.0.0.1:9/never/python.tar.gz'; // unreachable: nothing can be downloaded
	const pinFile = path.join(dir, 'pins.json');
	const cache = path.join(dir, 'cache');
	const rt = path.join(dir, 'rt');

	fs.writeFileSync(pinFile, JSON.stringify(pins));
	fs.mkdirSync(cache);
	fs.writeFileSync(path.join(cache, 'python.tar.gz'), 'not the real archive');
	const r = sh([path.join(SCRIPTS, 'stage-runtime.sh'), rt], { MARGIN_RUNTIME_PINS: pinFile, MARGIN_RUNTIME_CACHE: cache });

	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /does not match its pinned sha256/);
	assert.equal(fs.existsSync(path.join(cache, 'python.tar.gz')), false);
	assert.equal(fs.existsSync(path.join(rt, 'python')), false, 'nothing may be staged from an unverified file');
});
