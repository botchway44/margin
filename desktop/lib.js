// Small pure helpers, kept apart from Electron so they can be tested with plain node.
const fs = require('node:fs');
const path = require('node:path');

/**
 * The folder named on the command line (`electron . ~/project`), or null.
 * argv is [electron, app path, ...extras]: flags and the app's own folder are not a project.
 */
function folderFromArgv(argv, cwd = process.cwd()) {
	const here = path.resolve(__dirname);
	const folders = argv
		.slice(1)
		.filter((a) => !a.startsWith('-') && !a.includes('://')) // a margin:// link is not a folder
		.map((a) => path.resolve(cwd, a))
		.filter((a) => a !== here);

	return folders.length ? folders[folders.length - 1] : null;
}

/** Only the chat app itself may load in the window; everything else goes to the real browser. */
function isInternalUrl(url, base) {
	try {
		return new URL(url).origin === new URL(base).origin;
	} catch {
		return false;
	}
}

function isOpenableExternally(url) {
	try {
		const { protocol } = new URL(url);

		return protocol === 'https:' || protocol === 'http:';
	} catch {
		return false;
	}
}

function windowTitle(folder) {
	return folder ? `Margin - ${path.basename(folder)} (${folder})` : 'Margin';
}

/**
 * Where run.sh, store/, browser/, scripts/ and the built UI live. In a packaged app they sit in
 * <Resources>/margin; in development they are the repository root, next to desktop/.
 */
function resourceRoot({ packaged, resourcesPath, dev = path.resolve(__dirname, '..') }) {
	return packaged ? path.join(resourcesPath, 'margin') : dev;
}

/**
 * True only for the real packaged app. The development app (build/Margin.app, Electron renamed by make-app.sh) also
 * reports isPackaged because its executable is not called "Electron", but it is started with a folder
 * (`Margin .`), which sets process.defaultApp: that one runs the repository's files.
 */
function isPackagedApp(app, proc = process) {
	return Boolean(app && app.isPackaged) && !proc.defaultApp;
}

const GGUF_EXTRA = /^(mmproj|mtp)|-draft/i;

/** True for a regular file (links followed) whose first four bytes are "GGUF": the same test run.sh makes before it hands a file to llama-server. */
function isGgufFile(file, fsApi) {
	let fd;

	try {
		if (!fsApi.statSync(file).isFile()) return false;
		fd = fsApi.openSync(file, 'r');
		const buf = Buffer.alloc(4);

		return fsApi.readSync(fd, buf, 0, 4, 0) === 4 && buf.toString('latin1') === 'GGUF';
	} catch {
		return false;
	} finally {
		if (fd !== undefined) {
			try {
				fsApi.closeSync(fd);
			} catch {
				/* nothing to close */
			}
		}
	}
}

/** The first-shard or single-file chat models under dir (depth-limited), skipping vision and drafter files. */
function findModels(dir, fsApi, depth = 4) {
	const found = [];

	function walk(d, left) {
		let entries;

		try {
			entries = fsApi.readdirSync(d, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			const full = path.join(d, e.name);

			// a symlinked folder (LM Studio and others use them) is a folder too
			let isDir = e.isDirectory();

			if (!isDir && e.isSymbolicLink && e.isSymbolicLink() && fsApi.statSync) {
				try {
					isDir = fsApi.statSync(full).isDirectory();
				} catch {
					isDir = false;
				}
			}
			if (isDir) {
				if (left > 0) walk(full, left - 1);
			} else if (/\.gguf$/i.test(e.name) && !GGUF_EXTRA.test(e.name) && !/-0*([2-9]|[1-9]\d+)-of-\d+\.gguf$/i.test(e.name) /* same rule as run.sh and store firstrun_state.py _SHARD */ && isGgufFile(full, fsApi)) {
				found.push(full);
			}
		}
	}
	walk(dir, depth);

	return found.sort();
}

/** The data folder run.sh uses (store/src/chatstore/datadir.py; desktop/datadir.js holds the same rule on the real file system, this one takes an injected fs so tests can fake it, and checks existsSync where datadir.js checks isDirectory): MARGIN_DATA_DIR, else ~/.margin, else the old ~/.llama-ui-lab while that is the only one. */
function dataFolder(env, fsApi) {
	if (env.MARGIN_DATA_DIR) return env.MARGIN_DATA_DIR;
	const home = env.HOME || '';
	const current = path.join(home, '.margin');
	const old = path.join(home, '.llama-ui-lab');

	return fsApi && !fsApi.existsSync(current) && fsApi.existsSync(old) ? old : current;
}

/** Folders searched for a chat model, in order. run.sh searches the same list in the same order: MODELS, the data folder's models/, then the other apps' folders. */
function modelDirs(env, fsApi) {
	const home = env.HOME || '';

	return [env.MODELS, path.join(dataFolder(env, fsApi), 'models'), path.join(home, '.lmstudio/models'), path.join(home, '.cache/llama.cpp'), path.join(home, 'Library/Caches/llama.cpp')].filter(Boolean);
}

const MODEL_FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.gguf$/i; // the .gguf ending in any letter case, like run.sh and the store

/** The MODEL_FILE of server.env the way run.sh reads it: the first line whose name passes the name check wins; `refused` is the first line that did not (kept so the search skips it). */
function modelFileName(env, fsApi) {
	const data = dataFolder(env, fsApi);
	let text;

	try {
		text = fsApi.readFileSync(env.SERVER_ENV || path.join(data, 'server.env'), 'utf8');
	} catch {
		return { data, name: null, refused: null };
	}
	let refused = null;

	for (const line of String(text).split('\n')) {
		if (!line.startsWith('MODEL_FILE=')) continue;
		const value = line.slice('MODEL_FILE='.length);

		if (MODEL_FILE_NAME.test(value) && !value.includes('..') && value.length <= 200) return { data, name: value, refused };
		refused ??= value;
	}

	return { data, name: null, refused };
}

/** The chat model run.sh would use: MODEL if it exists, else MODEL_FILE inside the data folder's models/, else the first real .gguf in modelDirs, else null. */
function findChatModel(env, fsApi) {
	if (env.MODEL) return fsApi.existsSync(env.MODEL) ? env.MODEL : null;

	// MODEL_FILE (the first-run download or "a file I already have"): a plain name inside models/, ending at a real model file. A refused one is not found again by the search.
	const { data, name, refused: refusedName } = modelFileName(env, fsApi);
	const shown = name ?? refusedName;
	const refused = shown ? path.join(data, 'models', shown) : null;

	if (name) {
		try {
			if (/\.gguf$/i.test(fsApi.realpathSync(refused)) && isGgufFile(refused, fsApi)) return refused;
		} catch {
			/* a dangling link: refused */
		}
	}

	// run.sh keeps preferring the model that was already set up under LM Studio's folder with its old default name
	const legacy = path.join(env.HOME || '', '.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf');

	if (!env.MODELS && fsApi.existsSync(legacy)) return legacy;

	for (const dir of modelDirs(env, fsApi)) {
		const first = findModels(dir, fsApi).find((f) => f !== refused);

		if (first) return first;
	}

	return null;
}

/**
 * The runtime folder inside the packaged app (Resources/margin/runtime: Python, llama-server), or null when this build has
 * none (a developer run, or a build made with --no-runtime). An explicit MARGIN_RUNTIME always wins.
 */
function bundledRuntime({ env, packaged, root, fsApi }) {
	const dir = env.MARGIN_RUNTIME || (packaged ? path.join(root, 'runtime') : null);

	return dir && fsApi.existsSync(dir) ? dir : null;
}

/** The program paths inside a runtime folder (run.sh uses the same ones). */
function bundledPaths(runtime) {
	return runtime ? { python: path.join(runtime, 'python/bin/python3'), llama: path.join(runtime, 'llama/llama-server') } : { python: null, llama: null };
}

/** The home folder shown as ~ (never the user name). */
function tilde(file, home) {
	return home && file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file;
}

/**
 * Is everything Margin needs from this Mac there? Pure: env is { HOME, PATH, LLAMA_SERVER?, MODEL?, MODELS? },
 * fsApi is { existsSync, readdirSync } (node:fs or a fake). The same places run.sh looks.
 * Returns { ok, items: [{ id, ok, label, found, help }] }.
 */
function checkSetup(env, fsApi) {
	const home = env.HOME || '';
	const pathDirs = String(env.PATH || '').split(':').filter(Boolean);
	const has = (file) => fsApi.existsSync(file);
	const firstIn = (dirs, name) => dirs.map((d) => path.join(d, name)).find(has) || null;

	// run.sh tests these with -x, so a file that exists but cannot run does not count (a fake fs without accessSync: existence)
	const canRun = (file) => {
		if (!file || !has(file)) return false;
		if (typeof fsApi.accessSync !== 'function') return true;
		try {
			fsApi.accessSync(file, fs.constants.X_OK);

			return true;
		} catch {
			return false;
		}
	};
	const bundled = bundledPaths(env.MARGIN_RUNTIME);
	const bundledLlama = canRun(bundled.llama) ? bundled.llama : null;
	const bundledPython = canRun(env.MARGIN_PYTHON) ? env.MARGIN_PYTHON : canRun(bundled.python) ? bundled.python : null;
	// The user's own llama-server first (LLAMA_SERVER, PATH, ~/.local, Homebrew); the one inside the app only when there is none.
	const server = env.LLAMA_SERVER
		? has(env.LLAMA_SERVER) ? env.LLAMA_SERVER : null
		: firstIn([...pathDirs, path.join(home, '.local/share/llama.cpp/bin'), '/opt/homebrew/bin', '/usr/local/bin'], 'llama-server') || bundledLlama;
	const model = findChatModel(env, fsApi);
	const uv = bundledPython || firstIn([...pathDirs, path.join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.cargo/bin')], 'uv');

	const items = [
		{
			id: 'llama-server',
			ok: Boolean(server),
			label: 'llama.cpp (llama-server)',
			found: server,
			help: 'Install it with Homebrew: brew install llama.cpp'
		},
		{
			id: 'model',
			ok: Boolean(model),
			label: 'A model file (.gguf)',
			found: model,
			help: 'Download a .gguf model and put it in the folder ~/.margin/models (create it if needed).'
		},
		{
			id: 'uv',
			ok: Boolean(uv),
			label: 'uv (runs the chat store)',
			found: uv,
			help: 'Install it with Homebrew: brew install uv'
		}
	];

	for (const i of items) i.shown = i.found ? tilde(i.found, home) : null;

	return { ok: items.every((i) => i.ok), items };
}

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => HTML_ESCAPES[c]);

/** The first-run page, as a complete HTML document (shown through a data: URL, so it needs no files). */
function setupPage(result) {
	const rows = result.items
		.map((i) => `<li class="${i.ok ? 'ok' : 'miss'}"><b>${i.ok ? 'Found' : 'Missing'}: ${esc(i.label)}${i.ok && i.shown ? ` (${esc(i.shown)})` : ''}</b>${i.ok ? '' : `<br><span>${esc(i.help)}</span>`}</li>`)
		.join('');

	return `<!doctype html><meta charset="utf-8"><title>Margin setup</title>
<style>
body{font:15px -apple-system,system-ui,sans-serif;background:#111;color:#ddd;display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:36rem;padding:2rem}h1{font-size:1.3rem;margin:0 0 .4rem}p{color:#999;line-height:1.5}
ul{list-style:none;padding:0;margin:1.2rem 0}li{padding:.6rem .8rem;margin:.4rem 0;border-radius:8px;background:#1b1b1b;border-left:4px solid #6b9}
li.miss{border-color:#e6a23c}li span{color:#aaa;font-size:.9em}
.row{display:flex;gap:.7rem;margin-top:1rem}a.btn{padding:.55rem 1rem;border-radius:8px;text-decoration:none;background:#2a2a2a;color:#eee}
a.primary{background:#3b7f5c}
</style>
<main data-testid="setup"><h1>Margin needs a few things first</h1>
<p>Margin runs the AI model on your own Mac. These parts are not part of the app, so they have to be installed once.</p>
<ul>${rows}</ul>
<div class="row"><a class="btn primary" id="guide" href="margin://guide">Open the setup guide</a><a class="btn" id="retry" href="margin://retry">Try again</a></div></main>`;
}

module.exports = { isPackagedApp, folderFromArgv, isInternalUrl, isOpenableExternally, windowTitle, resourceRoot, bundledRuntime, bundledPaths, findModels, findChatModel, modelDirs, checkSetup, setupPage };
