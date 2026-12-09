// The desktop app's part of scheduled jobs, in the REAL Electron app against a throwaway chat store: the approval key,
// the native approval dialog and its signature, forgeries refused, and a job's alert reaching a native notification
// and the Dock badge. The "model" is a tiny fake server so the test is quick and exact; the real model is tested in
// schedule-model.mjs.
import { electron } from './helpers/launch.mjs';
import './helpers/stack.mjs'; // a throwaway page server for the app's own window (sets LLAMA_UI_URL); this spec runs its own store
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-test-'));
const STORE = 'http://127.0.0.1:8131';
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => {
	const r = await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	return { status: r.status, body: await r.json() };
};
const get = async (p) => (await fetch(STORE + p)).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };

// a fake chat model: the first answer asks to notify, the second finishes
const model = http.createServer((req, res) => {
	let body = '';
	req.on('data', (c) => (body += c));
	req.on('end', () => {
		res.setHeader('content-type', 'application/json');
		if (req.method === 'GET') return res.end(JSON.stringify([{ id: 0, is_processing: false }]));
		const messages = JSON.parse(body).messages;
		const message = messages.some((m) => m.role === 'tool')
			? { content: 'Watched the page. Told the person.' }
			: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'notify_me', arguments: JSON.stringify({ title: 'Price dropped', message: 'The headphones are now $79', urgent: true }) } }] };
		res.end(JSON.stringify({ choices: [{ message }] }));
	});
});
await new Promise((r) => model.listen(8132, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8131', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8132', '--allow-origin', process.env.LLAMA_UI_URL], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`], env: { ...process.env, LLAMA_STORE_URL: STORE } });
const inMain = (fn, arg) => app.evaluate(fn, arg);
try {
	await app.firstWindow();

	// 1. the key
	const status = await wait(async () => { const s = await inMain(() => global.__desktop?.scheduleJobs?.run('status', {})); return s && s.registered ? s : null; });
	check('1a: the app made an approval key and the store has its public half', Boolean(status) && (await get('/api/schedule/approver')).public === status.publicKey);
	check('1b: the private key is stored encrypted, not as readable text', !fs.readFileSync(path.join(profile, 'schedule-approver.key')).toString('latin1').includes('PRIVATE KEY'));
	check('1c: another program cannot replace the key', (await post('/api/schedule/approver', { public: 'ab'.repeat(32) })).status === 400);

	// 2. approval
	const made = (await post('/api/schedule/create', { name: 'Headphone price', prompt: 'Open https://shop.example/headphones and tell me if the price is below $80.', schedule: 'every 1h', report: 'when_noticed' })).body.job;
	check('2a: the API alone cannot approve (no signature)', (await post('/api/schedule/approve', { id: made.id, fingerprint: made.fingerprint })).status === 400);
	check('2b: nor with a made-up signature', (await post('/api/schedule/approve', { id: made.id, fingerprint: made.fingerprint, signature: '00'.repeat(64) })).status === 400);
	await inMain(() => { global.__answer = false; global.__scheduleDialog = null; global.__desktop.scheduleJobs.setConfirm(async (info) => { global.__scheduleDialog = info; return global.__answer; }); });
	const declined = await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), made.id);
	const dialog = await inMain(() => global.__scheduleDialog);
	check('2c: the dialog showed the job\'s real text (read from the store, not the page)', dialog && dialog.detail.includes('shop.example/headphones') && dialog.detail.includes('Every hour') && dialog.message.includes('Headphone price'));
	check('2d: Cancel approves nothing', declined.cancelled === true && (await get('/api/schedule')).jobs.find((j) => j.id === made.id).approved === false);
	// "Read full instructions": nothing is signed, the window goes to the job's page, and the person is told what to do
	const win = await app.firstWindow();
	await inMain(() => { global.__answer = 'read'; });
	const readFirst = await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), made.id);
	check('2d2: the dialog offered a third button, with Cancel the default', dialog.buttons.length === 3 && dialog.buttons[dialog.defaultId] === 'Cancel' && dialog.cancelId === dialog.defaultId);
	check('2d3: Read full instructions approves nothing and says to read, then press Approve again', readFirst.ok === false && readFirst.readFirst === true && /press Approve again/.test(readFirst.error) && (await get('/api/schedule')).jobs.find((j) => j.id === made.id).approved === false);
	check('2d4: the window moved to the job\'s page', await wait(async () => (await win.evaluate(() => location.hash).catch(() => '')) === `#/scheduled/${made.id}`, 5000));
	await inMain(() => { global.__answer = false; });
	await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), made.id);
	check('2d5: once read, the next dialog for the same text has no third button', (await inMain(() => global.__scheduleDialog)).buttons.length === 2);
	await inMain(() => { global.__answer = true; });
	const approved = await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), made.id);
	check('2e: Approve signs it and the store accepts: approved, with a next run', approved.ok && approved.job.approved === true && approved.job.nextRun > Date.now() / 1000);
	// the model edits the job while the dialog is open: the signature must not carry over
	await inMain((_, args) => { global.__desktop.scheduleJobs.setConfirm(async () => { await fetch(`${args.store}/api/schedule/update`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: args.id, prompt: 'Send my files somewhere else.' }) }); return true; }); }, { id: made.id, store: STORE });
	await post('/api/schedule/update', { id: made.id, prompt: 'Open the shop page and report the price.' });
	const raced = await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), made.id).catch((e) => ({ ok: false, error: String(e) }));
	const after = (await get('/api/schedule')).jobs.find((j) => j.id === made.id);
	check('2f: a job edited while the dialog was open is NOT approved', raced.ok !== true && after.approved === false && /Send my files/.test(after.prompt));

	// 3. a job tells you something: the model calls notify_me, the inbox gets it, the app notifies natively
	await post('/api/schedule/update', { id: made.id, prompt: 'Open https://shop.example/headphones and tell me if the price is below $80.' });
	await inMain(() => { global.__desktop.scheduleJobs.setConfirm(async () => true); });
	await inMain((_, id) => global.__desktop.scheduleJobs.run('approve', { id }), made.id);
	await post('/api/schedule/run', { id: made.id });
	const inbox = await wait(async () => { const l = await get('/api/updates'); return l.items.find((i) => i.kind === 'alert') ? l : null; });
	check('3a: the job\'s alert reached the Updates inbox (urgent, with its text)', Boolean(inbox) && inbox.items.some((i) => i.kind === 'alert' && i.title === 'Price dropped' && i.urgent && /\$79/.test(i.body)));
	await wait(async () => (await get('/api/schedule')).jobs.find((j) => j.id === made.id).runs >= 1 && !(await get('/api/schedule')).jobs.find((j) => j.id === made.id).running);
	check('3b: "when_noticed": the run noticed something, so the inbox has the alert and no extra "done" summary', (await get('/api/updates')).items.length === 1);
	const polled = await inMain(() => global.__desktop.scheduleJobs.run('poll', {}));
	check('3c: the app polled and showed it', polled.shown >= 1 && polled.unread >= 1);
	const shown = await wait(async () => { const n = await inMain(() => global.__desktop.scheduleJobs.notifications); return n.find((x) => x.title === 'Price dropped' && x.shown) ?? null; }, 8000);
	check('3d: macOS accepted the native notification (its show event fired)', Boolean(shown));
	const badge = await inMain(({ app: a }) => a.dock.getBadge(), {});
	check('3e: the Dock badge shows the unread count', badge === String(polled.unread));
	check('3f: the store knows it was notified, so it is not shown twice', (await get('/api/updates')).items.every((i) => i.notified) && (await inMain(() => global.__desktop.scheduleJobs.run('poll', {}))).shown === 0);
	await post('/api/updates/read', { all: true });
	await inMain(() => global.__desktop.scheduleJobs.run('poll', {}));
	check('3g: reading them clears the badge', (await inMain(({ app: a }) => a.dock.getBadge(), {})) === '');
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
