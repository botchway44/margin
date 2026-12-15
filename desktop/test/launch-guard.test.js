'use strict';
// C-73 / C-67: every real-app spec starts the app through test/helpers/launch.mjs, which keeps the window off screen and
// refuses to run against the live app (ports 8123/8124, ~/.margin, ~/.llama-ui-lab, the app's own profile).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HOME = os.homedir();
const safe = (extra = {}) => ({
	env: { LLAMA_UI_URL: 'http://127.0.0.1:18123', LLAMA_STORE_URL: 'http://127.0.0.1:18124', MARGIN_DATA_DIR: path.join(os.tmpdir(), 'x-data'), ...extra },
	args: ['.', `--user-data-dir=${path.join(os.tmpdir(), 'x-profile')}`]
});
const load = () => import('./helpers/guard.mjs');

test('a throwaway launch is allowed', async () => {
	const { problems } = await load();

	assert.deepEqual(problems(safe()), []);
});

test('the live store port 8124 is refused, however it is written', async () => {
	const { problems } = await load();

	for (const url of ['http://127.0.0.1:8124', 'http://localhost:8124', 'http://127.0.0.1:8124/']) {
		assert.ok(problems(safe({ env: undefined, ...{} })).length === 0);
		const s = safe();

		s.env.LLAMA_STORE_URL = url;
		assert.ok(problems(s).some((p) => /live port/.test(p)), url);
	}
});

test('the live model/UI port 8123 is refused', async () => {
	const { problems } = await load();
	const s = safe();

	s.env.LLAMA_UI_URL = 'http://127.0.0.1:8123';
	assert.ok(problems(s).some((p) => /LLAMA_UI_URL.*live port/.test(p)));
});

test('missing urls (the app would fall back to the live ports) are refused', async () => {
	const { problems } = await load();
	const s = safe();

	delete s.env.LLAMA_UI_URL;
	delete s.env.LLAMA_STORE_URL;
	assert.equal(problems(s).filter((p) => /not set/.test(p)).length, 2);
});

test('the live data folders and profiles are refused', async () => {
	const { problems } = await load();

	for (const folder of [path.join(HOME, '.margin'), path.join(HOME, '.llama-ui-lab'), path.join(HOME, '.margin', 'sub')]) {
		const s = safe({ MARGIN_DATA_DIR: folder });

		assert.ok(problems(s).some((p) => /live data folder/.test(p)), folder);
	}
	const s = safe();

	s.args = ['.', `--user-data-dir=${path.join(HOME, 'Library', 'Application Support', 'Margin')}`];
	assert.ok(problems(s).some((p) => /live profile/.test(p)));
	s.args = ['.'];
	assert.ok(problems(s).some((p) => /no --user-data-dir/.test(p)));
});

test('the launcher itself refuses before it starts anything', async () => {
	const { electron } = await import('./helpers/launch.mjs');

	await assert.rejects(() => electron.launch({ args: ['.', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'g-'))}`], env: { LLAMA_UI_URL: 'http://127.0.0.1:8123', LLAMA_STORE_URL: 'http://127.0.0.1:8124' } }), /refusing to launch the app against live data/);
});

test('removeOwnTempDir removes only a temp folder with the launcher\'s own name, never a path from outside', async () => {
	const { removeOwnTempDir } = await import('./helpers/launch.mjs');
	const own = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
	const otherName = fs.mkdtempSync(path.join(os.tmpdir(), 'g-'));
	const outside = fs.mkdtempSync(path.join(HOME, 'desktop-profile-'));
	const nested = path.join(own, 'desktop-profile-inner');

	try {
		fs.mkdirSync(nested);
		removeOwnTempDir(otherName, 'desktop-profile-');
		removeOwnTempDir(outside, 'desktop-profile-');
		removeOwnTempDir(nested, 'desktop-profile-');
		assert.ok(fs.existsSync(otherName), 'a temp folder with another name stays');
		assert.ok(fs.existsSync(outside), 'a folder outside the OS temp folder stays, whatever its name');
		assert.ok(fs.existsSync(nested), 'a folder nested deeper than the temp folder stays');
		removeOwnTempDir(own, 'desktop-profile-');
		assert.ok(!fs.existsSync(own), 'its own folder is removed');
		removeOwnTempDir(own, 'desktop-profile-'); // already gone: no error
	} finally {
		for (const folder of [own, otherName, outside]) fs.rmSync(folder, { recursive: true, force: true });
	}
});

test('every desktop spec starts the app through the shared launcher (and none imports playwright\'s _electron itself)', () => {
	const specs = fs.readdirSync(__dirname).filter((f) => f.endsWith('.mjs'));
	const bad = specs.filter((f) => /_electron/.test(fs.readFileSync(path.join(__dirname, f), 'utf8')));

	assert.ok(specs.length > 10);
	assert.deepEqual(bad, [], 'import { electron } from ./helpers/launch.mjs instead');
	const raw = specs.filter((f) => /\.launch\(/.test(fs.readFileSync(path.join(__dirname, f), 'utf8')) && !/helpers\/launch\.mjs/.test(fs.readFileSync(path.join(__dirname, f), 'utf8')));

	assert.deepEqual(raw, []);
});

test('no spec talks to the live ports', () => {
	const dirs = [__dirname, path.join(__dirname, 'support')];
	const specs = dirs.flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.mjs')).map((f) => path.join(d, f)));
	// only whole-line comments are dropped ('http://...' contains //, so a trailing-comment strip would hide the very urls we look for)
	const bad = specs.filter((f) => /127(\.|\\\.)0(\.|\\\.)0(\.|\\\.)1:812[34]\b|localhost:812[34]\b/.test(fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, ''))).map((f) => path.relative(__dirname, f));

	assert.deepEqual(bad, [], 'use the throwaway stack (helpers/stack.mjs): UI / STORE');
});
