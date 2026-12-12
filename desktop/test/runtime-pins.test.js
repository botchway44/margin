// The pins for the bundled runtime, and the staging script's refusal to use anything that does not match them.
// No network: the dry run prints and exits; the mismatch case uses an unreachable address.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { load, validate, get, flagsPassedByRunSh, missingFromHelp, unsafeLinks } = require('../scripts/runtime-pins');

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

test('the flags checked at staging are read from run.sh itself', () => {
	const flags = flagsPassedByRunSh(fs.readFileSync(path.resolve(__dirname, '../../run.sh'), 'utf8'));

	for (const f of ['--tools', '--tools-runtime', '--spec-type', '--spec-draft-model', '--spec-draft-n-max', '--no-reasoning-preserve', '--slot-save-path', '--cache-ram', '--cache-type-k', '--cache-type-v', '--mmproj', '--path', '--port', '-m', '-c', '-b', '-ub', '-np', '-fa', '-ngl', '-cms']) {
		assert.ok(flags.includes(f), `${f} is passed by run.sh but not found by the reader`);
	}
	assert.ok(!flags.includes('-n') && !flags.includes('-x') && !flags.includes('-e'), 'shell tests are not llama-server flags');
	assert.equal(get(load(), 'llama.requiredFlagValues')['--spec-type'], 'draft-mtp');
});

test('missingFromHelp matches whole words: --tools-runtime does not stand in for --tools; the draft-mtp value is checked', () => {
	const help = '--tools-runtime X   where\n-c, --ctx-size N\n--spec-type [none|draft-mtp|ngram]';

	assert.deepEqual(missingFromHelp(help, ['--tools', '--tools-runtime', '-c', '--ctx-size']), ['--tools']);
	assert.deepEqual(missingFromHelp(help, ['--spec-type'], { '--spec-type': 'draft-mtp' }), []);
	assert.deepEqual(missingFromHelp('--spec-type [none|ngram]', ['--spec-type'], { '--spec-type': 'draft-mtp' }), ['--spec-type draft-mtp']);
	assert.deepEqual(missingFromHelp('-cm only', ['-c']), ['-c']);
});

test('unsafeLinks refuses absolute symlinks and links that leave the folder, and allows relative ones inside', () => {
	const d = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-links-'));

	try {
		fs.mkdirSync(path.join(d, 'a'));
		fs.writeFileSync(path.join(d, 'a/f'), 'x');
		fs.symlinkSync('f', path.join(d, 'a/ok'));
		fs.symlinkSync('../a/f', path.join(d, 'a/ok2'));
		assert.deepEqual(unsafeLinks(d), []);
		fs.symlinkSync('/etc/hosts', path.join(d, 'abs'));
		fs.symlinkSync('../../outside', path.join(d, 'a/up'));
		fs.symlinkSync(path.join(fs.realpathSync(d), 'a/f'), path.join(d, 'a/abs-inside')); // absolute even though it points inside
		assert.deepEqual(unsafeLinks(d).sort(), ['a/abs-inside -> ' + path.join(fs.realpathSync(d), 'a/f'), 'a/up -> ../../outside', 'abs -> /etc/hosts']);
		const r = sh(['-c', `node "${SCRIPTS}/runtime-pins.js" check-links "${d}"`]);

		assert.notEqual(r.status, 0);
		assert.match(r.stderr, /symlinks that leave/);
	} finally {
		fs.rmSync(d, { recursive: true, force: true });
	}
});

test('the committed license texts are tied to the pins, the notices and each other', () => {
	const pins = validate(load());
	const dir = path.resolve(__dirname, '../runtime-licenses');
	const notices = fs.readFileSync(path.resolve(__dirname, '../../THIRD_PARTY_NOTICES.md'), 'utf8');
	const ps = pins.python.licenseSource;

	assert.equal(ps.version, pins.python.version);
	assert.equal(ps.release, pins.python.release);
	assert.ok(notices.includes(ps.sha256) && notices.includes(ps.archive), 'the notices must name the archive the Python texts came from');
	assert.ok(notices.includes(pins.python.version) && notices.includes(`b${pins.llama.version.replace(/^b/, '')}`));
	assert.equal(pins.llama.licenseSource.tag, pins.llama.version);
	for (const f of [...ps.files, ...pins.llama.licenseSource.files]) {
		assert.ok(fs.statSync(path.join(dir, f)).size > 100, `${f} is missing or empty`);
	}
	// every vendored component has its own words in the notices (a missing row turns this red)
	const words = pins.llama.licenseSource.noticeWords;

	assert.deepEqual(Object.keys(words).sort(), [...pins.llama.licenseSource.files].sort(), 'noticeWords must cover exactly the llama license files');
	for (const [file, word] of Object.entries(words)) assert.ok(notices.toLowerCase().includes(word.toLowerCase()), `${file}: THIRD_PARTY_NOTICES.md has no row mentioning "${word}"`);
	// the dir holds exactly the files the pins list: no stray text, no unlisted component
	assert.deepEqual(fs.readdirSync(dir).sort(), [...ps.files, ...pins.llama.licenseSource.files].sort());
	for (const f of pins.llama.licenseSource.files) assert.ok(fs.readFileSync(path.join(dir, f), 'utf8').includes(`llama.cpp ${pins.llama.version}`), `${f} does not say which llama.cpp tag it came from`);
	// the versions the notices quote are the ones staging recorded
	assert.match(notices, /OpenSSL[^\n]*\| 3\.5\.10 \|/);
	assert.match(notices, /SQLite[^\n]*\| 3\.55\.0 \|/);
});

test('unsafeLinks resolves chains: a link that reaches outside through another link is refused', () => {
	const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-chain-'));
	const top = path.join(parent, 'top');

	try {
		fs.mkdirSync(path.join(top, 'x/y'), { recursive: true });
		fs.symlinkSync('../..', path.join(top, 'x/y/d')); // d is top (inside)
		fs.symlinkSync('d/../../q', path.join(top, 'x/y/e')); // through d, then ../.. : <parent>/q, outside
		const bad = unsafeLinks(top);

		assert.ok(bad.some((b) => b.startsWith('x/y/e')), `e escapes: ${bad.join('; ')}`);
		assert.ok(!bad.some((b) => b.startsWith('x/y/d')), 'd itself stays inside');
	} finally {
		fs.rmSync(parent, { recursive: true, force: true });
	}
});

test('a version mismatch between the license source and the binaries is refused', () => {
	const p = load();

	p.python.licenseSource.release = '20260101';
	assert.throws(() => validate(p), /licenseSource/);
	const q = load();

	q.llama.licenseSource.tag = 'b1';
	assert.throws(() => validate(q), /llama\.licenseSource\.tag/);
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
	assert.match(r.stdout, /would check llama-server --help lists: .*--tools-runtime.*draft-mtp/);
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
	assert.deepEqual(fs.readdirSync(cache).filter((f) => f.endsWith('.part')), [], 'no half-downloaded file is left behind');
	fs.rmSync(dir, { recursive: true, force: true });
});

test('stage-runtime.sh leaves no __pycache__ behind after it runs the staged Python', () => {
	const lines = fs.readFileSync(path.join(SCRIPTS, 'stage-runtime.sh'), 'utf8').split('\n');
	const at = (re) => lines.map((l, i) => (re.test(l) ? i : -1)).filter((i) => i >= 0);
	const runs = at(/"\$RT\/python\/bin\/python3"/);
	const sweeps = at(/find "\$RT\/python" -name __pycache__ -type d -prune -exec rm -rf/);
	const firstRun = Math.min(...runs);

	assert.ok(runs.length >= 2, 'the script runs the staged Python (import check and version listing)');
	const env = at(/^export PYTHONDONTWRITEBYTECODE=1/);

	assert.ok(env.length === 1 && env[0] < firstRun, 'PYTHONDONTWRITEBYTECODE=1 must be exported before the first Python run');
	assert.ok(sweeps.length >= 1 && Math.max(...sweeps) > Math.max(...runs), 'the __pycache__ sweep must come after the last Python run');
});
