const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { folderFromArgv, isInternalUrl, isOpenableExternally, windowTitle } = require('../lib');

const app = path.resolve(__dirname, '..');

test('folderFromArgv ignores the app itself and flags', () => {
	assert.equal(folderFromArgv(['electron', '.'], app), null);
	assert.equal(folderFromArgv(['electron', app], '/'), null);
	assert.equal(folderFromArgv(['electron', '.', '--inspect=5858'], app), null);
});

test('folderFromArgv takes the last folder, resolved against cwd', () => {
	assert.equal(folderFromArgv(['electron', '.', '/work/proj'], app), '/work/proj');
	assert.equal(folderFromArgv(['electron', '.', 'sub/dir'], '/work'), '/work/sub/dir');
	assert.equal(folderFromArgv(['electron', '.', '/a', '/b'], app), '/b');
});

test('only the chat app origin is internal', () => {
	const base = 'http://127.0.0.1:8123';
	assert.equal(isInternalUrl('http://127.0.0.1:8123/#/chat/x', base), true);
	assert.equal(isInternalUrl('http://127.0.0.1:8124/api', base), false);
	assert.equal(isInternalUrl('https://evil.example/', base), false);
	assert.equal(isInternalUrl('not a url', base), false);
});

test('only http(s) links are handed to the real browser', () => {
	assert.equal(isOpenableExternally('https://github.com/openai/mcpfs'), true);
	assert.equal(isOpenableExternally('file:///etc/passwd'), false);
	assert.equal(isOpenableExternally('javascript:alert(1)'), false);
	assert.equal(isOpenableExternally('x-apple.systempreferences:'), false);
});

test('window title shows the folder', () => {
	assert.equal(windowTitle(null), 'Margin');
	assert.equal(windowTitle('/Users/me/proj'), 'Margin - proj (/Users/me/proj)');
});

const { resourceRoot, findModels, checkSetup, setupPage } = require('../lib');

// a fake file system: files is a set of absolute paths. A file starts with the GGUF magic unless it is in `junk`; `links` maps a link path to its target
// (the link path is in `files` too); `texts` is what readFileSync returns for a path.
function fakeFs(files, { junk = new Set(), links = {}, texts = {} } = {}) {
	const all = [...files];
	const dirs = new Set();

	for (const f of all) for (let d = path.dirname(f); d !== '/'; d = path.dirname(d)) dirs.add(d);
	const resolve = (p) => (links[p] === undefined ? p : resolve(links[p]));

	return {
		existsSync: (p) => files.has(p) || dirs.has(p),
		readdirSync: (d) => {
			if (!dirs.has(d)) throw new Error('ENOENT');
			const names = new Set();

			for (const f of [...all, ...dirs]) if (path.dirname(f) === d) names.add(f);

			return [...names].map((full) => ({ name: path.basename(full), isDirectory: () => dirs.has(full) }));
		},
		statSync: (p) => {
			const real = resolve(p);

			if (dirs.has(real)) return { isFile: () => false, isDirectory: () => true };
			if (files.has(real)) return { isFile: () => true, isDirectory: () => false };
			throw new Error('ENOENT');
		},
		realpathSync: (p) => {
			const real = resolve(p);

			if (!files.has(real) && !dirs.has(real)) throw new Error('ENOENT');

			return real;
		},
		openSync: (p) => resolve(p),
		readSync: (fd, buf) => buf.write(junk.has(fd) ? 'junk' : 'GGUF', 0, 'latin1'),
		closeSync: () => {},
		readFileSync: (p) => {
			if (texts[p] === undefined) throw new Error('ENOENT');

			return texts[p];
		}
	};
}

test('resourceRoot: packaged app uses Resources/margin, development uses the repository', () => {
	assert.equal(resourceRoot({ packaged: true, resourcesPath: '/Applications/Margin.app/Contents/Resources' }), '/Applications/Margin.app/Contents/Resources/margin');
	assert.equal(resourceRoot({ packaged: false, resourcesPath: '/x', dev: '/repo' }), '/repo');
});

test('findModels skips vision and drafter files and later shards', () => {
	const fs = fakeFs(new Set(['/m/a/big-00001-of-00003.gguf', '/m/a/big-00002-of-00003.gguf', '/m/a/mmproj-big.gguf', '/m/a/mtp-big.gguf', '/m/b/small.gguf', '/m/readme.txt']));

	assert.deepEqual(findModels('/m', fs), ['/m/a/big-00001-of-00003.gguf', '/m/b/small.gguf']);
	assert.deepEqual(findModels('/nowhere', fs), []);
});

test('findModels skips a .gguf that is not a regular file starting with the GGUF magic (run.sh does the same)', () => {
	const fs = fakeFs(new Set(['/m/junk.gguf', '/m/real.gguf', '/m/dir.gguf/inner.txt']), { junk: new Set(['/m/junk.gguf']), links: {} });

	assert.deepEqual(findModels('/m', fs), ['/m/real.gguf']);
});

test('checkSetup: a folder with only a junk .gguf is not a model, like run.sh says', () => {
	const fs = fakeFs(new Set(['/h/.margin/models/junk.gguf']), { junk: new Set(['/h/.margin/models/junk.gguf']) });

	assert.equal(checkSetup({ HOME: '/h', PATH: '/p' }, fs).items[1].ok, false);
});

test('checkSetup: MODEL_FILE in server.env names the model inside the data folder models/ (a link to a real .gguf is fine)', () => {
	const env = { HOME: '/h', PATH: '/p', MARGIN_DATA_DIR: '/d' };
	const files = new Set(['/d/models/mine.gguf', '/elsewhere/theirs.gguf']);
	const withEnv = (text, extra = {}) => fakeFs(new Set([...files, ...(extra.files ?? [])]), { texts: { '/d/server.env': text }, links: { '/d/models/mine.gguf': '/elsewhere/theirs.gguf', ...(extra.links ?? {}) }, junk: extra.junk });

	assert.equal(checkSetup(env, withEnv('CONTEXT=8192\nMODEL_FILE=mine.gguf\n')).items[1].found, '/d/models/mine.gguf');
	// the name check refuses a path, and the refused name is not found again by the search
	const tricky = fakeFs(new Set(['/d/models/a/b.gguf']), { texts: { '/d/server.env': 'MODEL_FILE=a/b.gguf\n' } });

	assert.equal(checkSetup(env, tricky).items[1].ok, false);
});

test('checkSetup: a MODEL_FILE that is a link to a non-model is refused and the search does not pick it up again', () => {
	const env = { HOME: '/h', PATH: '/p', MARGIN_DATA_DIR: '/d' };
	const fs = fakeFs(new Set(['/d/models/a.gguf', '/etc/passwd']), { texts: { '/d/server.env': 'MODEL_FILE=a.gguf\n' }, links: { '/d/models/a.gguf': '/etc/passwd' } });

	assert.equal(checkSetup({ ...env, MODELS: '/d/models' }, fs).items[1].ok, false);
});

test('checkSetup: nothing installed lists all three as missing with help', () => {
	const r = checkSetup({ HOME: '/h', PATH: '/usr/bin' }, fakeFs(new Set()));

	assert.equal(r.ok, false);
	assert.deepEqual(r.items.map((i) => [i.id, i.ok]), [['llama-server', false], ['model', false], ['uv', false]]);
	assert.ok(r.items.every((i) => i.help.length > 10));
});

test('checkSetup: finds each part in the places run.sh looks', () => {
	const r = checkSetup(
		{ HOME: '/h', PATH: '/usr/bin' },
		fakeFs(new Set(['/h/.local/share/llama.cpp/bin/llama-server', '/h/.llama-ui-lab/models/q.gguf', '/opt/homebrew/bin/uv']))
	);

	assert.equal(r.ok, true);
	assert.deepEqual(r.items.map((i) => i.found), ['/h/.local/share/llama.cpp/bin/llama-server', '/h/.llama-ui-lab/models/q.gguf', '/opt/homebrew/bin/uv']);
});

test('checkSetup: PATH, LLAMA_SERVER, MODEL and MODELS overrides', () => {
	const files = new Set(['/p/llama-server', '/o/ls', '/o/m.gguf', '/lib/x/y.gguf', '/p/uv']);

	assert.equal(checkSetup({ HOME: '/h', PATH: '/p' }, fakeFs(files)).items[0].found, '/p/llama-server');
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', LLAMA_SERVER: '/o/ls' }, fakeFs(files)).items[0].found, '/o/ls');
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', LLAMA_SERVER: '/gone' }, fakeFs(files)).items[0].ok, false);
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', MODEL: '/o/m.gguf' }, fakeFs(files)).items[1].found, '/o/m.gguf');
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', MODEL: '/gone.gguf' }, fakeFs(files)).items[1].ok, false);
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', MODELS: '/lib' }, fakeFs(files)).items[1].found, '/lib/x/y.gguf');
});

test('setupPage names what is missing, escapes text, and has both buttons', () => {
	const html = setupPage({ ok: false, items: [{ id: 'x', ok: false, label: 'A <b>', found: null, help: 'do "this"' }, { id: 'y', ok: true, label: 'Fine', found: '/f', help: '' }] });

	assert.match(html, /Missing: A &lt;b&gt;/);
	assert.match(html, /do &quot;this&quot;/);
	assert.match(html, /Found: Fine/);
	assert.match(html, /margin:\/\/guide/);
	assert.match(html, /margin:\/\/retry/);
});

test('checkSetup: LM Studio layout (publisher/repo/file, shards) is found and shown with ~', () => {
	const f = '/h/.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf';
	const r = checkSetup({ HOME: '/h', PATH: '/p' }, fakeFs(new Set([f, f.replace('00001', '00002'), '/h/.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/mmproj-x.gguf'])));

	assert.equal(r.items[1].ok, true);
	assert.equal(r.items[1].found, f);
	assert.match(setupPage(r), /Found: A model file \(\.gguf\) \(~\/\.lmstudio\/models\/ggml-org/);
});

test('checkSetup: empty folders, or only helper files, are no model', () => {
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p' }, fakeFs(new Set(['/h/.lmstudio/models/a/b/readme.md']))).items[1].ok, false);
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p' }, fakeFs(new Set(['/h/.lmstudio/models/a/b/mmproj-x.gguf', '/h/.lmstudio/models/a/b/mtp-x.gguf', '/h/.lmstudio/models/a/b/m-draft-q4.gguf']))).items[1].ok, false);
});

test('checkSetup: llama.cpp cache, MODELS folder, and a symlinked folder count', () => {
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p' }, fakeFs(new Set(['/h/.cache/llama.cpp/x.gguf']))).items[1].ok, true);
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p' }, fakeFs(new Set(['/h/Library/Caches/llama.cpp/x.gguf']))).items[1].ok, true);
	assert.equal(checkSetup({ HOME: '/h', PATH: '/p', MODELS: '/m' }, fakeFs(new Set(['/m/a/b/c/d.gguf']))).items[1].ok, true);

	const link = {
		existsSync: (p) => !p.includes('Qwen4'),
		statSync: (p) => ({ isDirectory: () => !p.endsWith('.gguf'), isFile: () => p.endsWith('.gguf') }),
		openSync: () => 1,
		readSync: (fd, buf) => buf.write('GGUF', 0, 'latin1'),
		closeSync: () => {},
		readdirSync: (d) => (d === '/h/.lmstudio/models' ? [{ name: 'pub', isDirectory: () => false, isSymbolicLink: () => true }] : d === '/h/.lmstudio/models/pub' ? [{ name: 'm.gguf', isDirectory: () => false }] : [])
	};

	assert.equal(checkSetup({ HOME: '/h', PATH: '/p' }, link).items[1].found, '/h/.lmstudio/models/pub/m.gguf');
});

test('the dev app (renamed Electron started with a folder) is not the packaged app', () => {
	const { isPackagedApp } = require('../lib');

	assert.equal(isPackagedApp({ isPackaged: true }, { defaultApp: true }), false); // build/Margin.app .
	assert.equal(isPackagedApp({ isPackaged: true }, {}), true); // the released Margin.app
	assert.equal(isPackagedApp({ isPackaged: false }, {}), false); // plain electron .
	assert.equal(isPackagedApp(undefined, {}), false);
});

// findChatModel agrees with run.sh (store/tests/test_model_choice_parity.py runs both on the same folders)
const { findChatModel, modelDirs } = require('../lib');

test('findChatModel: the .gguf ending counts in any letter case, in MODEL_FILE and in the search', () => {
	const env = { HOME: '/h', MARGIN_DATA_DIR: '/d' };

	assert.equal(findChatModel(env, fakeFs(new Set(['/d/models/Big.GGUF']))), '/d/models/Big.GGUF');
	assert.equal(findChatModel(env, fakeFs(new Set(['/d/models/a.gguf', '/d/models/Mine.GGUF']), { texts: { '/d/server.env': 'MODEL_FILE=Mine.GGUF\n' } })), '/d/models/Mine.GGUF');
});

test('findChatModel: the first MODEL_FILE line with a good name wins, a bad line before it is skipped, and later lines never win', () => {
	const env = { HOME: '/h', MARGIN_DATA_DIR: '/d' };
	const files = new Set(['/d/models/a.gguf', '/d/models/mine.gguf', '/d/models/other.gguf']);

	assert.equal(findChatModel(env, fakeFs(files, { texts: { '/d/server.env': 'MODEL_FILE=../bad.gguf\nMODEL_FILE=mine.gguf\n' } })), '/d/models/mine.gguf');
	assert.equal(findChatModel(env, fakeFs(files, { texts: { '/d/server.env': 'MODEL_FILE=mine.gguf\nMODEL_FILE=other.gguf\n' } })), '/d/models/mine.gguf');
});

test('findChatModel: the data folder models/ is searched right after MODELS and before the other apps folders; ~/.margin is not searched when the data folder is elsewhere', () => {
	assert.deepEqual(modelDirs({ HOME: '/h', MARGIN_DATA_DIR: '/d', MODELS: '/m' }, fakeFs(new Set())), ['/m', '/d/models', '/h/.lmstudio/models', '/h/.cache/llama.cpp', '/h/Library/Caches/llama.cpp']);
	assert.equal(findChatModel({ HOME: '/h', MARGIN_DATA_DIR: '/d' }, fakeFs(new Set(['/h/.lmstudio/models/x.gguf', '/d/models/y.gguf', '/h/.margin/models/z.gguf']))), '/d/models/y.gguf');
});

test('findChatModel: with no MARGIN_DATA_DIR the data folder is ~/.margin, or the old ~/.llama-ui-lab while that is the only one (like datadir.py)', () => {
	const env = { HOME: '/h' };

	assert.equal(findChatModel(env, fakeFs(new Set(['/h/.llama-ui-lab/models/old.gguf']))), '/h/.llama-ui-lab/models/old.gguf');
	assert.equal(findChatModel(env, fakeFs(new Set(['/h/.llama-ui-lab/models/old.gguf', '/h/.margin/models/new.gguf']))), '/h/.margin/models/new.gguf');
});
