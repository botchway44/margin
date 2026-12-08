// The container-engine setup screens, in the REAL Electron app, against a THROWAWAY chat store (:8210), a page server (:8211) serving this
// worktree's UI build (built with the store baked in:  VITE_STORE_URL=http://127.0.0.1:8210 npm run build), a fake release server (:8212),
// a temp profile and temp data folders. The live store (:8124), llama-server (:8123) and the real profile are never touched. NO real
// download and NO real VM: the "release" is three tiny fake files, `limactl` and `docker` are pretend scripts (store/tests/runtime_fakes.py),
// and no other engine is looked for (--runtime-search-home points at an empty folder).
// At 1440, 768 and 390, for the whole guided flow:
//   Home > Container engine row > "why" > "size" (what it downloads) > Install > the first try fails (the pretend engine will not start):
//   a plain reason + Try again > the second try resumes (finished files are kept) and shows progress > ready (engine tested) > Remove asks first >
//   back to "why". Each screen: no horizontal overflow, one decision, the right Back, tap targets >= 44px on the phone width.
import { _electron as electron } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { keepOffScreen } from './support/quiet.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
const STORE = 'http://127.0.0.1:8210';
const UI = 'http://127.0.0.1:8211';
const REL = 'http://127.0.0.1:8212';
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const get = async (p) => (await fetch(STORE + p)).json();
const wait = async (fn, ms = 30000) => { for (let t = 0; t < ms; t += 200) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

// the fake release: three tiny files and a manifest that points at the server below
const rel = path.join(tmp, 'release');
execFileSync('uv', ['run', '-q', 'python', 'tests/make_fake_release.py', rel, REL], { cwd: storeDir, env: { ...process.env, PYTHONPATH: path.join(storeDir, 'tests') } });
// the release server sends the image slowly so the progress screen can be seen, and honours "resume from byte N"
const releaseServer = http.createServer((req, res) => {
	const file = path.join(rel, path.basename(new URL(req.url, REL).pathname));
	if (!fs.existsSync(file)) return res.writeHead(404).end();
	const data = fs.readFileSync(file);
	const from = req.headers.range ? Number(/bytes=(\d+)-/.exec(req.headers.range)?.[1] ?? 0) : 0;
	res.writeHead(from ? 206 : 200, { 'content-length': data.length - from, ...(from ? { 'content-range': `bytes ${from}-${data.length - 1}/${data.length}` } : {}) });
	const body = data.subarray(from);
	const slow = file.endsWith('.img');
	let at = 0;
	const send = () => { if (at >= body.length) return res.end(); res.write(body.subarray(at, at + 32768)); at += 32768; slow ? setTimeout(send, 220) : setImmediate(send); };
	send();
});
await new Promise((r) => releaseServer.listen(8212, '127.0.0.1', r));

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(8211, '127.0.0.1', r));

const runtimeDir = path.join(tmp, 'runtime');
const emptyHome = path.join(tmp, 'no-engines');
fs.mkdirSync(emptyHome);
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8210', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--runtime-dir', runtimeDir, '--runtime-manifest', path.join(rel, 'manifest.json'), '--runtime-search-home', emptyHome, '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8213', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));
check('the store knows there is no engine and can install one', await wait(async () => (await get('/api/runtime')).state === 'needs-install'));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	await keepOffScreen(app);
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	check('the window is hidden and off the screen', await mainWin('return !w.isVisible();'));
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const screenIs = (name, ms = 30000) => wait(async () => (await page.getByTestId('runtime-page').getAttribute('data-screen').catch(() => null)) === name, ms);
	const hash = () => page.evaluate(() => location.hash.split('?')[0]);
	const smallTargets = (width) => page.evaluate(({ width }) => width > 500 ? [] : [...document.querySelectorAll('[data-testid="runtime-page"] button')].filter((b) => b.getBoundingClientRect().height < 44 && b.getBoundingClientRect().height > 0).map((b) => b.textContent.trim()), { width });
	const shotDir = process.env.SHOT_DIR || tmp;
	fs.mkdirSync(shotDir, { recursive: true });
	// the window is hidden, so the page is captured from inside Electron (a hidden window cannot be screenshotted from outside)
	const shot = async (name, w) => { const b64 = await mainWin('return w.webContents.capturePage().then((i) => i.toPNG().toString("base64"));'); fs.writeFileSync(path.join(shotDir, `${name}-${w}.png`), Buffer.from(b64, 'base64')); };
	const failFlag = path.join(runtimeDir, 'managed', 'fail');

	for (const w of [1440, 768, 390]) {
		await size(w, w === 390 ? 844 : 900);
		// Home > the Container engine row opens the setup (a visible way in)
		await page.evaluate(() => { location.hash = '#/home'; });
		await page.getByTestId('runtime-row').waitFor({ timeout: 20000 });
		await shot('home', w);
		check(`@${w}: Home shows the Container engine row with a "Set up" chip`, (await page.getByTestId('runtime-row').innerText()).includes('Set up'));
		await page.getByTestId('runtime-row').click();
		check(`@${w}: the row opens the setup page (${await hash()})`, (await hash()) === '#/runtime');
		check(`@${w}: screen 1 is "why"`, await screenIs('why'));
		check(`@${w}: nothing was downloaded just by looking`, !fs.existsSync(path.join(runtimeDir, 'managed')));
		check(`@${w}: why: no overflow, one forward button`, (await noOverflow()) && (await page.getByTestId('runtime-page').getByRole('button', { name: 'Continue' }).count()) === 1 && (await page.getByTestId('runtime-install').count()) === 0);
		check(`@${w}: why: tap targets ok (${(await smallTargets(w)).join(',') || 'none small'})`, (await smallTargets(w)).length === 0);
		await shot('why', w);
		// Back from "why" returns to Home
		await page.getByTestId('runtime-back').click();
		check(`@${w}: Back from the first screen goes to Home (${await hash()})`, await wait(async () => (await hash()) === '#/home'));
		await page.getByTestId('runtime-row').click();
		await screenIs('why');
		// step 2: what it downloads, and the one button that agrees
		await page.getByTestId('runtime-continue').click();
		check(`@${w}: screen 2 is "size" and says it in words`, (await screenIs('size')) && /download/.test(await page.getByTestId('runtime-size-line').innerText()));
		check(`@${w}: size: no overflow, tap targets ok`, (await noOverflow()) && (await smallTargets(w)).length === 0);
		await shot('size', w);
		await page.getByRole('button', { name: 'Not now' }).click();
		check(`@${w}: "Not now" goes back to why, nothing downloaded`, (await screenIs('why')) && !fs.existsSync(path.join(runtimeDir, 'managed', 'downloads')));
		await page.getByTestId('runtime-continue').click();
		await screenIs('size');
		// the first try fails: the pretend engine will not start (made after the folder exists so it is there when Install runs)
		fs.mkdirSync(path.join(runtimeDir, 'managed'), { recursive: true });
		fs.writeFileSync(failFlag, '');
		await page.getByTestId('runtime-install').click();
		check(`@${w}: the install shows progress`, await screenIs('installing', 15000));
		check(`@${w}: installing: a bar, no overflow`, (await page.getByTestId('runtime-bar').count()) === 1 && (await noOverflow()));
		await shot('installing', w);
		check(`@${w}: the failed start is a plain reason with Try again`, (await screenIs('install-failed', 60000)) && /did not start/.test(await page.getByTestId('runtime-install-failed').innerText()));
		check(`@${w}: failed: no overflow, tap targets ok, the reason is not a bare code`, (await noOverflow()) && (await smallTargets(w)).length === 0 && !/Traceback|KeyError|bad request/.test(await page.getByTestId('runtime-install-failed').innerText()));
		await shot('failed', w);
		const kept = fs.existsSync(path.join(runtimeDir, 'managed', 'downloads', 'image.img'));
		check(`@${w}: what was downloaded is kept for the next try`, kept);
		fs.rmSync(failFlag);
		await page.getByRole('button', { name: 'Try again' }).click();
		check(`@${w}: the second try gets all the way to ready`, await screenIs('ready', 90000));
		const s = await get('/api/runtime');
		check(`@${w}: the store agrees: managed engine, tested, running (${s.state}, ${s.engine?.kind}, checks ${s.checks.filter((c) => c.ok).length}/${s.checks.length})`, s.state === 'ready' && s.engine.kind === 'managed' && s.checks.length >= 4 && s.checks.every((c) => c.ok));
		check(`@${w}: ready: no overflow, tap targets ok`, (await noOverflow()) && (await smallTargets(w)).length === 0);
		await shot('ready', w);
		// Home now says the engine is ready
		await page.getByTestId('runtime-back').click();
		await page.getByTestId('runtime-row').waitFor();
		check(`@${w}: Home's row now shows the engine, not "Set up"`, await wait(async () => (await page.getByTestId('runtime-row').innerText()).includes("Margin's own engine")));
		await page.getByTestId('runtime-row').click();
		await screenIs('ready');
		// Remove asks first
		await page.getByTestId('runtime-remove').click();
		check(`@${w}: Remove opens its own question first`, await screenIs('remove'));
		check(`@${w}: nothing is removed until the person confirms`, fs.existsSync(path.join(runtimeDir, 'managed', 'installed.json')));
		await page.getByRole('button', { name: 'Keep it' }).click();
		check(`@${w}: "Keep it" leaves everything as it was`, (await screenIs('ready')) && fs.existsSync(path.join(runtimeDir, 'managed', 'installed.json')));
		await page.getByTestId('runtime-remove').click();
		await screenIs('remove');
		check(`@${w}: remove: no overflow, tap targets ok`, (await noOverflow()) && (await smallTargets(w)).length === 0);
		await shot('remove', w);
		await page.getByTestId('runtime-remove-confirm').click();
		check(`@${w}: confirmed: the engine is gone and the page is back to "why"`, (await screenIs('why', 30000)) && !fs.existsSync(path.join(runtimeDir, 'managed')));
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	releaseServer.close();
	for (const l of fs.readdirSync('/tmp').filter((n) => n.startsWith('margin-'))) { try { if (fs.readlinkSync(path.join('/tmp', l)).startsWith(tmp)) fs.unlinkSync(path.join('/tmp', l)); } catch { /* not a link of ours */ } }
	if (results.some((r) => !r)) console.log('screenshots kept in', tmp);
	else fs.rmSync(tmp, { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
