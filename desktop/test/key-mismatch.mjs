// C-70 in the REAL Electron app: the store holds a DIFFERENT approval key than the app's (as after the rename).
// Throwaway everything: store on :8186 with its own folders, a fake page server on :8187, a temp profile with a mock keychain, a fake
// `osascript` (the store's own native yes) that only counts. The live store (:8124), llama-server (:8123) and the real data folder
// are never touched.
//   1. start-up only looks: the store's key is still the old one
//   2. Cancel in the app's dialog: nothing changes, the old approval still counts, the message is plain, osascript was never asked
//   3. Replace + the store's yes: the store holds the app's key, the OLD approval no longer counts, a new task is approved by the new key
//   4. the store refuses a replacement that skips the app (no nonce / from a web page)
import { _electron as electron } from 'playwright-core';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'key-mismatch-'));
const STORE = 'http://127.0.0.1:8186';
const UIPORT = 8187;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const get = async (p) => (await fetch(STORE + p)).json();
const post = async (p, body, headers = {}) => { const r = await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const wait = async (fn, ms = 30000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const publicOf = (pair) => crypto.createPublicKey(pair.privateKey).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');

const ui = http.createServer((req, res) => {
	if (req.url === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Margin test</title><body>test page</body>');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));

// the store's own yes: a fake osascript that counts how often it was asked and presses "Replace key"
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
const askedFile = path.join(tmp, 'osascript-asked');
fs.writeFileSync(path.join(bin, 'osascript'), `#!/bin/sh\necho asked >> "${askedFile}"\necho "button returned:Replace key, gave up:false"\n`, { mode: 0o755 });
const asked = () => (fs.existsSync(askedFile) ? fs.readFileSync(askedFile, 'utf8').trim().split('\n').length : 0);

const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8186', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8188', '--allow-origin', `http://127.0.0.1:${UIPORT}`], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MARGIN_DATA_DIR: tmp } });
let app = null;
try {
	await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

	// the "old" approval key: the test holds its private half, the app never will
	const old = crypto.generateKeyPairSync('ed25519');
	const oldPub = publicOf(old);
	await post('/api/schedule/approver', { public: oldPub });
	const made = (name) => post('/api/schedule/create', { name, prompt: `Do ${name}.`, schedule: 'every 2h', report: 'always' }).then((r) => r.job);
	const first = await made('Old approved task');
	const sig = crypto.sign(null, Buffer.from(`llama-ui-lab approve v1:${first.id}:${first.fingerprint}`), old.privateKey).toString('hex');
	await post('/api/schedule/approve', { id: first.id, fingerprint: first.fingerprint, signature: sig });
	const approvedNow = async (id) => (await get('/api/schedule')).jobs.find((j) => j.id === id)?.approved === true;
	check('0: the old key approved the first task', await approvedNow(first.id));
	const second = await made('Task to approve again');

	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
	app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: `http://127.0.0.1:${UIPORT}`, LLAMA_STORE_URL: STORE } });
	const page = await app.firstWindow();
	await page.waitForURL(new RegExp(`127\\.0\\.0\\.1:${UIPORT}`), { timeout: 90000 });
	await wait(() => app.evaluate(() => Boolean(global.__desktop?.scheduleJobs)));
	const hooks = (answer) => app.evaluate((_, a) => { const c = global.__desktop.scheduleJobs; global.__keyAsked = 0; c.setConfirmKey(async (info) => { global.__keyAsked++; global.__keyInfo = info; return a; }); c.setConfirm(async () => 'approve'); }, answer);
	const keyAsked = () => app.evaluate(() => global.__keyAsked);
	const viaIpc = (id) => page.evaluate((j) => window.desktop.schedule.run('approve', { id: j }), id);

	// 1. start-up only looks
	await new Promise((r) => setTimeout(r, 3000));
	check('1: after start-up the store still holds the OLD key (never swapped silently)', (await get('/api/schedule/approver')).public === oldPub);

	// 2. Cancel
	await hooks('cancel');
	const cancelled = await viaIpc(second.id);
	check('2a: Cancel: the answer says the key changed and nothing was approved', cancelled.ok === false && cancelled.keyChanged === true && cancelled.cancelled === true);
	check('2b: the dialog was shown exactly once, with Cancel as the default', (await keyAsked()) === 1 && (await app.evaluate(() => global.__keyInfo.defaultId)) === 1);
	check('2c: the store still holds the old key, and the old approval still counts', (await get('/api/schedule/approver')).public === oldPub && (await approvedNow(first.id)));
	check('2d: the store was never asked for its own yes', asked() === 0);
	check('2e: the message is plain (no file path, no route)', /approval key changed/i.test(cancelled.error) && !/approver\.json|~\/|\/api\//.test(cancelled.error));

	// 3. Replace
	await hooks('replace');
	const replaced = await viaIpc(second.id);
	const appKey = (await page.evaluate(() => window.desktop.schedule.run('status', {}))).publicKey;
	check('3a: Replace: the second task was approved right away', replaced.ok === true && (await approvedNow(second.id)));
	check('3b: the store holds the app\'s own key now', (await get('/api/schedule/approver')).public === appKey && appKey !== oldPub);
	check('3c: the store asked its own yes, once', asked() === 1);
	check('3d: the OLD approval no longer counts (the task needs approving again)', !(await approvedNow(first.id)));

	// 4. a replacement that skips the app
	const rogue = crypto.generateKeyPairSync('ed25519');
	check('4a: no challenge, no replacement', (await post('/api/schedule/approver/replace', { public: publicOf(rogue), nonce: 'a'.repeat(32), proof: 'b'.repeat(128) })).status === 400);
	check('4b: a web page cannot even ask', (await post('/api/schedule/approver/challenge', { public: publicOf(rogue) }, { Origin: `http://127.0.0.1:${UIPORT}` })).status === 403);
	check('4c: the key is still the app\'s', (await get('/api/schedule/approver')).public === appKey && asked() === 1);
} finally {
	if (app) await app.close().catch(() => {});
	store.kill();
	ui.close();
}
const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
