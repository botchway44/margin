// Sheets writes, slice 3a: a prepared change is approved ONLY through the desktop app's own dialog, in the REAL Electron app.
// Throwaway everything: a chat store on :8191 (its own folders, an in-memory Keychain, a fake Google on :8193 that serves a spreadsheet and
// records every write), a fake page server on :8192, a temp profile with a mock keychain. The live store (:8124), llama-server (:8123), ~/.margin
// and the real Keychain and Google are never touched. The native dialog is replaced by the controller's own test hook (setConfirm), which also
// hands the spec the dialog's text. There is no screen of Margin's own in this slice (the card is slice 3b), so this runs once, at one size.
//   1. prepare through the store's tool route: nothing is written, the result line is the card's id
//   2. the dialog is built from the store's record: the words, the cells, Cancel is the default; Cancel signs nothing and writes nothing
//   3. a web page (the page token) cannot approve, with or without a signature; a signature the app did not make is refused
//   4. Approve: the app signs, the store writes ONCE as RAW, the sheet holds the new values, the state is written
//   5. the same approval again changes nothing (one approval, one write)
//   6. a cell changed by someone else before Approve: nothing is written, the state is stale, the new value is reported
//   7. Undo is its own change with its own dialog; approving it puts the old values back
import { electron } from './helpers/launch.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'change-approval-'));
const STORE = 'http://127.0.0.1:8191';
const UIPORT = 8192;
const UI = `http://127.0.0.1:${UIPORT}`;
const GOOGLE = 'http://127.0.0.1:8193';
const SSID = '1AbCdEfGhIjKlMnOpQrStUv';
const CONV = 'chat-e2e';
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 30000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const post = async (url, body, headers = {}) => { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const sheet = async () => (await fetch(`${GOOGLE}/__state?email=ana@example.com&ssid=${SSID}`)).json();
const cell = async (a1) => { const s = await sheet(); return s.tabs['Full time'][Number(a1.slice(1)) - 1][a1.charCodeAt(0) - 65]; };

const ui = http.createServer((req, res) => {
	if (req.url === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Margin test</title><body>test page</body>');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));

const flags = ['--port', '8191', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8194', '--allow-origin', UI];
const store = spawn('uv', ['run', '-q', 'python', path.join(import.meta.dirname, 'change-store.py'), ...flags], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp, FAKE_GOOGLE_PORT: '8193' } });
let app = null;
try {
	await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));
	const token = await fetchPageToken(STORE, UI);
	const page_ = { 'x-margin-ui': token };
	const prepare = async (cells) => {
		const reply = await post(`${STORE}/api/google/tool`, { tool: 'sheets_update', args: { account: 'ana@example.com', id: SSID, tab: 'Full time', cells }, convId: CONV }, page_);

		return { text: reply.text, id: /^Prepared (c-[0-9a-f]{12}): /.exec(reply.text || '')?.[1] };
	};
	const change = async (id) => (await (await fetch(`${STORE}/api/changes/${id}?convId=${CONV}`, { headers: page_ })).json()).change;

	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
	app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
	const page = await app.firstWindow();
	await page.waitForURL(new RegExp(`127\\.0\\.0\\.1:${UIPORT}`), { timeout: 90000 });
	await wait(() => app.evaluate(() => Boolean(global.__desktop?.scheduleJobs)));
	await wait(async () => (await fetch(`${STORE}/api/schedule/approver`).then((r) => r.json())).public); // the app registered its key
	await new Promise((r) => setTimeout(r, 5000)); // the signed-in bridge says hello: the store knows the app's pairing token
	const answer = (a) => app.evaluate((_, x) => { global.__asked = []; global.__answer = x; global.__desktop.scheduleJobs.setConfirm(async (info) => { global.__asked.push(info); return global.__answer; }); }, a);
	const asked = () => app.evaluate(() => global.__asked);
	const viaIpc = (id) => page.evaluate((i) => window.desktop.schedule.run('approve-change', { id: i }), id);

	// 1. prepare
	const first = await prepare([{ cell: 'C296', value: 'Closed' }, { cell: 'D296', value: 'ama' }, { cell: 'F296', value: 42 }]);
	check('1a: the tool answers with a prepared id and says nothing is written', Boolean(first.id) && /Nothing is written yet/.test(first.text));
	check('1b: the sheet was not touched (no write reached Google)', (await sheet()).writes.length === 0 && (await cell('C296')) === 'Interviewing');
	const record = await change(first.id);
	check('1c: the record holds the cells with old and new values and is waiting', record.state === 'waiting' && record.cells.length === 3 && record.cells[0].before === 'Interviewing' && record.cells[0].after === 'Closed');
	check('1d: the record is not an open GET', (await fetch(`${STORE}/api/changes/${first.id}`)).status === 403);

	// 2. the dialog, and Cancel
	await answer('cancel');
	const cancelled = await viaIpc(first.id);
	const [info] = await asked();
	check('2a: Cancel: nothing signed, nothing written, still waiting', cancelled.ok === false && cancelled.cancelled === true && (await sheet()).writes.length === 0 && (await change(first.id)).state === 'waiting');
	check('2b: the dialog says what changes and whose', info.message === 'Change 3 cells in a Google Sheet?' && info.detail.includes('Account: ana@example.com') && info.detail.includes('Spreadsheet: Hiring tracker 2026') && info.detail.includes('Tab: Full time'));
	check('2c: it lists each cell old to new, and Cancel is the default and Escape', info.detail.includes('C296: "Interviewing" -> "Closed"') && info.detail.includes('F296: (empty) -> 42') && info.defaultId === 1 && info.cancelId === 1 && info.buttons.join() === 'Approve,Cancel');

	// 3. what a web page can do
	const digest = (await post(`${STORE}/api/changes/deny`, { id: 'c-000000000000', convId: CONV }, page_)).status; // (a probe of the deny route's shape; nothing real is denied)
	const forged = await post(`${STORE}/api/changes/approve`, { id: first.id, digest: 'f'.repeat(64), signature: 'a'.repeat(128) }, page_);
	check('3a: the page token cannot approve, even with a signature-shaped body', forged.status === 403 && digest === 404);
	check('3b: no token at all cannot approve either', (await post(`${STORE}/api/changes/approve`, { id: first.id, digest: 'f'.repeat(64), signature: 'a'.repeat(128) })).status === 403);
	check('3c: still nothing written and still waiting', (await sheet()).writes.length === 0 && (await change(first.id)).state === 'waiting');

	// 4. Approve
	await answer('approve');
	const approved = await viaIpc(first.id);
	const writes = (await sheet()).writes;
	check('4a: the app signed and the store wrote: state written', approved.ok === true && approved.change.state === 'written');
	check('4b: Google got exactly ONE batch, RAW, with the three cells', writes.length === 1 && writes[0].valueInputOption === 'RAW' && writes[0].data.length === 3 && writes[0].data[0].range === "'Full time'!C296");
	check('4c: the sheet holds the new values (a number stayed a number)', (await cell('C296')) === 'Closed' && (await cell('D296')) === 'ama' && (await sheet()).underlying['Full time']['295,5'] === 42);

	// 5. the same approval again
	const again = await viaIpc(first.id);
	check('5: approving the same change again changes nothing', again.ok === false && /already handled/.test(again.error) && (await sheet()).writes.length === 1);

	// 6. stale
	const second = await prepare([{ cell: 'E296', value: 'ready' }, { cell: 'G296', value: 'x' }]);
	await post(`${GOOGLE}/__edit`, { email: 'ana@example.com', ssid: SSID, tab: 'Full time', row: 295, col: 4, value: 'typed by someone else' });
	await answer('approve');
	const stale = await viaIpc(second.id);
	check('6a: a cell changed meanwhile: nothing is written and the state is stale', stale.ok === true && stale.change.state === 'stale' && (await sheet()).writes.length === 1 && ((await cell('G296')) ?? '') === '');
	check('6b: the new value is reported', stale.change.nowShown?.E296 === 'typed by someone else');

	// 7. undo
	const undo = await post(`${STORE}/api/changes/undo`, { id: first.id, convId: CONV }, page_);
	check('7a: undo is a new change that is waiting and writes nothing yet', undo.status === 200 && undo.change.kind === 'undo' && undo.change.state === 'waiting' && (await cell('C296')) === 'Closed');
	await answer('approve');
	const undone = await viaIpc(undo.change.id);
	const [undoInfo] = await asked();
	check('7b: its own dialog says Undo', /^Undo the change to 3 cells\?$/.test(undoInfo.message));
	check('7c: approving it puts the old values back', undone.ok === true && undone.change.state === 'written' && (await cell('C296')) === 'Interviewing' && (await cell('D296')) === 'kwame' && (await cell('F296')) === '');
	check('7d: the first change now reads as undone', (await change(first.id)).state === 'undone');
} finally {
	if (app) await app.close().catch(() => {});
	store.kill();
	ui.close();
}
const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
