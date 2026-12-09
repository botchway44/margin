// REAL check of signed-in jobs: the real Electron app (temp profile) and a real throwaway chat store on :8131, a fake model.
// The person "signs in" by visiting a page in the visible agent browser that sets a cookie. A signedIn job then reads
// https://httpbin.org/cookies through the bridge and sees it; a job that is not signedIn does not. Needs the internet.
import { electron } from './helpers/launch.mjs';
import './helpers/stack.mjs'; // a throwaway page server for the app's own window (sets LLAMA_UI_URL); this spec runs its own store
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'signedin-test-'));
const STORE = 'http://127.0.0.1:8131';
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => {
	const r = await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	return { status: r.status, body: await r.json() };
};
const get = async (p) => (await fetch(STORE + p)).json();
const wait = async (fn, ms = 30000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };

// a fake model: first it opens the cookie page and reads it; then it reports what the last tool said
const model = http.createServer((req, res) => {
	let body = '';
	req.on('data', (c) => (body += c));
	req.on('end', () => {
		res.setHeader('content-type', 'application/json');
		if (req.method === 'GET') return res.end(JSON.stringify([{ id: 0, is_processing: false }]));
		const messages = JSON.parse(body).messages;
		const tools = messages.filter((m) => m.role === 'tool');
		const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
		const message = tools.length === 0
			? { content: '', tool_calls: [call('c1', 'browser_open', { url: 'https://httpbin.org/cookies' })] }
			: tools.length === 1
				? { content: '', tool_calls: [call('c2', 'browser_snapshot', {})] }
				: { content: `READ: ${tools.map((t) => t.content).join(' | ')}` };
		res.end(JSON.stringify({ choices: [{ message }] }));
	});
});
await new Promise((r) => model.listen(8132, '127.0.0.1', r));
const t = (n) => path.join(tmp, n);
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8131', '--db', t('chats.db'), '--schedule-dir', t('schedule'), '--prefs-file', t('prefs.json'), '--notebook-dir', t('notebooks'),
	'--chats-dir', t('chats'), '--log-dir', t('logs'), '--notes-dir', t('workspaces'), '--episodes-dir', t('episodes'), '--summarizer-file', t('summarizer.json'), '--workspace-file', t('workspace.json'),
	'--memory-dir', t('memory'), '--traces-url', '', '--no-sandbox', '--agent-url', 'http://127.0.0.1:8132'], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`], env: { ...process.env, LLAMA_STORE_URL: STORE } });
const inMain = (fn, arg) => app.evaluate(fn, arg);
const runAndWait = async (id) => {
	await post('/api/schedule/run', { id });
	await wait(async () => { const j = (await get('/api/schedule')).jobs.find((x) => x.id === id); return j.runs >= 1 && !j.running; });
	return (await get(`/api/schedule/runs?job=${id}&limit=1&full=1`)).runs[0];
};
try {
	await app.firstWindow();
	await wait(async () => (await inMain(() => global.__desktop?.scheduleJobs?.run('status', {})))?.registered);
	await inMain(() => { global.__dialog = null; global.__desktop.scheduleJobs.setConfirm(async (info) => { global.__dialog = info; return true; }); });

	// the person signs in: a visible tab in the agent browser, with a cookie set by the site
	const opened = await inMain(() => global.__desktop.agentBrowser.run('open', { url: 'https://httpbin.org/cookies/set?margin=yes' }));
	check('1a: the person\'s own tab opened in the visible browser', opened.ok === true);
	const before = await inMain(() => global.__desktop.agentBrowser.state());
	const visible = (await inMain(() => global.__desktop.agentBrowser.run('eval', { tab: global.__desktop.agentBrowser.state().active, js: 'document.body.innerText' }))).result;
	check('1b: that tab holds the cookie (the site said margin=yes)', /margin/.test(visible) && /yes/.test(visible));

	const signed = (await post('/api/schedule/create', { name: 'Read my account', prompt: 'Read the cookie page and report.', schedule: 'every 1h', report: 'always', access: [{ connector: 'web' }, { connector: 'sandbox' }, { connector: 'signed_in_browser' }] })).body.job;
	const plain = (await post('/api/schedule/create', { name: 'Read as a stranger', prompt: 'Read the cookie page and report.', schedule: 'every 1h', report: 'always' })).body.job;
	check('2a: the store keeps signedIn on the job', signed.access.some((g) => g.connector === 'signed_in_browser') && !plain.access.some((g) => g.connector === 'signed_in_browser') && signed.fingerprint !== plain.fingerprint);
	const approved = await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), signed.id);
	const dialog = await inMain(() => global.__dialog);
	// the dialog is built from the store's connector list: "It may use:" then one line per connector. (The older sentence "it can act as you on
	// sites you are logged in to" is gone: reported on the board as a question for the owner.)
	const top = dialog.detail.split('\n');
	check('2b: the dialog lists the signed-in browser, up top, among what the job may use', top[0] === 'It may use:' && top.slice(1, 5).some((l) => /My signed-in browser/.test(l)));
	check('2c: the store accepted the signature over the app\'s own fingerprint (signedIn included)', approved.ok === true && approved.job.approved === true);
	check('2d: turning it off voids the approval', (await post('/api/schedule/update', { id: signed.id, access: [{ connector: 'web' }, { connector: 'sandbox' }] })).body.job.approved === false);
	await post('/api/schedule/update', { id: signed.id, access: [{ connector: 'web' }, { connector: 'sandbox' }, { connector: 'signed_in_browser' }] });
	check('2e: and on again needs approving again', (await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), signed.id)).job.approved === true);
	await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), plain.id);

	const bridge = await wait(async () => { const j = await inMain(() => global.__desktop.signedInBridge.token().length); return j ? true : null; });
	check('3a: the app\'s bridge is running', Boolean(bridge));
	const run = await runAndWait(signed.id);
	const text = JSON.stringify(run.steps);
	check('3b: the signedIn job read the cookie page THROUGH the app and saw margin=yes', run.status === 'ok' && /margin/.test(run.answer) && /yes/.test(run.answer) && run.steps.every((s) => s.ok));
	console.log('     steps:', run.steps.map((s) => `${s.tool}:${s.ok}`).join(', '));
	const after = await inMain(() => global.__desktop.agentBrowser.state());
	check('3c: its tab is gone after the run and the person\'s tab is still the active one', after.tabs.length === before.tabs.length && after.active === before.active);

	const stranger = await runAndWait(plain.id);
	check('4: the job that is not signedIn did not see the cookie', !/margin/.test(JSON.stringify(stranger.steps)) && !/"margin"/.test(stranger.answer.replace(/Read as a stranger/g, '')));
	void text;
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	store.kill();
	model.close();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
