// Browser downloads in the REAL desktop app (C-359): a local fake server (never a real site) offers a csv, a program that says it is a csv, a 101 MB stream, a path-climbing
// name, a zip bomb, a page that starts several downloads, a blob: and a data: link. A throwaway store (helpers/stack.mjs) keeps them. STATE is checked: files on disk, the quarantine
// flag, the staging folder, the log lines and the notes the model would get. No window shows (helpers/launch.mjs).
import { electron } from './helpers/launch.mjs';
import { downloadIn } from './helpers/window.mjs';
import { DATA, UI_RE } from './helpers/stack.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));

const crc = (() => { const t = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; }); return (b) => { let c = -1; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }; })();
function zip(name, data) { // one deflated member
	const body = zlib.deflateRawSync(data);
	const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc(data), 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26);
	const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28);
	const cd = Buffer.concat([c, Buffer.from(name)]); const start = h.length + name.length + body.length;
	const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(start, 16);
	return Buffer.concat([h, Buffer.from(name), body, cd, e]);
}
const bomb = zip('xl/workbook.xml', Buffer.alloc(60 * 1024 * 1024, 48));

const attach = (name) => ({ 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` });
const server = http.createServer((req, res) => {
	const u = new URL(req.url, 'http://x');
	if (u.pathname === '/csv') return res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="report.csv"' }).end('a,b\n1,2\n');
	if (u.pathname === '/lie') return res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="totals.csv"' }).end(Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(64)]));
	if (u.pathname === '/trav') return res.writeHead(200, attach('../../evil.sh')).end('echo hi\n');
	if (u.pathname === '/bomb') return res.writeHead(200, attach('bomb.xlsx')).end(bomb);
	if (u.pathname === '/huge') { res.writeHead(200, attach('huge.bin')); const block = Buffer.alloc(1 << 20, 1); let n = 0; const go = () => { while (n < 150) { n++; if (!res.write(block)) return res.once('drain', go); } res.end(); }; res.on('close', () => (n = 1e9)); return go(); }
	if (u.pathname.startsWith('/slow')) { res.writeHead(200, { ...attach(`s${u.pathname.slice(5)}.txt`), 'content-length': '11' }); res.flushHeaders(); return void setTimeout(() => res.end('slow ' + u.pathname.slice(0, 6)), 1200); }
	if (u.pathname === '/dmg') return res.writeHead(200, attach('disk.dmg')).end(Buffer.alloc(2048));
	res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Exports</title><body>
<a href="/csv?token=zzz-secret">Download csv</a> <a href="/lie">Download lie</a> <a href="/trav">Download trav</a> <a href="/bomb">Download bomb</a> <a href="/huge">Download huge</a> <a href="/dmg">Download dmg</a>
<a download="data.csv" href="data:text/csv;base64,YSxiCjEsMgo=">Download data</a>
<button onclick="const b=new Blob(['x,y\\n3,4\\n'],{type:'text/csv'});const a=document.createElement('a');a.href=window.URL.createObjectURL(b);a.download='blob.csv';a.click()">Make blob</button>
<button onclick="for(let i=1;i<=5;i++){const a=document.createElement('a');a.href='/slow'+i;a.download='';document.body.append(a);a.click()}">Make five</button></body>`);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'user-downloads-'));
const app = await electron.launch({ args: [dir], env: { ...process.env, LLAMA_BROWSER_DOWNLOAD_WAIT_MS: '15000', MARGIN_DOWNLOADS_DIR: userDir } });
const staging = path.join(DATA, 'cache', 'downloads-in');
const chatDl = (chat) => path.join(DATA, 'chats', chat, 'work', 'downloads');
const ls = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((n) => !n.startsWith('.')).sort() : []);
const run = (action, args = {}) => app.evaluate((_e, [a, g]) => global.__testBrowser.run(a, g), [action, args]);
const lines = () => app.evaluate(() => global.__logs.slice());
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate(({}, _x) => { global.__logs = []; global.__desktop.makeBrowser({ network: { allow: () => true, proxy: false }, onLog: (l) => global.__logs.push(l) }); }, 0);
	const ref = async (tab, text, chat = 'chat-a') => Number((await run('snapshot', { tab, chat, report: true })).items.find((i) => i.includes(text)).match(/^\[(\d+)\]/)[1]);
	const A = 'chat-a', B = 'chat-b';
	const opened = await run('open', { url: base + '/', chat: A, report: true });
	check('the page opens', opened.ok === true, JSON.stringify(opened));
	let tab = opened.tab;
	const click = async (text, chat = A) => run('click', { tab, ref: await ref(tab, text, chat), chat, report: true });

	let r = await click('Download csv');
	check('csv: told as saved', r.downloads?.length === 1 && r.downloads[0].ok && r.downloads[0].type === 'csv' && r.downloads[0].host.startsWith('127.0.0.1'), JSON.stringify(r.downloads));
	check('csv: on disk in the chat folder with its bytes', fs.readFileSync(path.join(chatDl(A), 'report.csv'), 'utf8') === 'a,b\n1,2\n');
	if (process.platform === 'darwin') {
		let flag = '';
		try { flag = execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path.join(chatDl(A), 'report.csv')]).toString(); } catch { /* none */ }
		check('csv: carries the quarantine flag', flag.startsWith('0081;'), flag);
	}
	check('csv: also in the person\'s Downloads folder', fs.readFileSync(path.join(userDir, 'report.csv'), 'utf8') === 'a,b\n1,2\n');
	r = await click('Download csv');
	check('the same name is never overwritten', ls(chatDl(A)).includes('report (2).csv') && fs.readFileSync(path.join(chatDl(A), 'report.csv'), 'utf8') === 'a,b\n1,2\n');

	r = await click('Download lie');
	check('a csv that is a program is saved as an app and marked not opened', r.downloads?.[0]?.type === 'app' && r.downloads[0].notOpened === true, JSON.stringify(r.downloads));
	r = await click('Download dmg');
	check('a disk image is saved and marked not opened', r.downloads?.[0]?.type === 'disk image' && r.downloads[0].notOpened === true, JSON.stringify(r.downloads));
	r = await click('Download trav');
	check('a name that climbs stays inside downloads', /^work\/downloads\/[^/]*evil\.sh$/.test(r.downloads?.[0]?.path ?? '') && !fs.existsSync(path.join(DATA, 'chats', 'evil.sh')) && !fs.existsSync(path.join(DATA, 'evil.sh')), JSON.stringify(r.downloads));
	r = await click('Download bomb');
	check('a zip bomb is saved with no text copy and a plain note', r.downloads?.[0]?.ok === true && !r.downloads[0].textCopy && /50 MB/.test(r.downloads[0].note ?? ''), JSON.stringify(r.downloads));
	r = await click('Download data');
	check('a data: link is saved', r.downloads?.[0]?.ok === true && fs.readFileSync(path.join(chatDl(A), 'data.csv'), 'utf8') === 'a,b\n1,2\n', JSON.stringify(r.downloads));
	const fresh = await run('open', { url: base + '/', chat: A, report: true }); tab = fresh.tab;
	r = await click('Make blob');
	check('a blob: download is saved', r.downloads?.[0]?.ok === true && fs.readFileSync(path.join(chatDl(A), 'blob.csv'), 'utf8') === 'x,y\n3,4\n', JSON.stringify(r.downloads));
	r = await click('Download huge');
	check('a stream over 100 MB is cancelled with a plain sentence', r.downloads?.[0]?.ok === false && r.downloads[0].refused === 'not saved: over 100 MB' && !ls(chatDl(A)).includes('huge.bin'), JSON.stringify(r.downloads));
	check('no .part is left in staging', ls(staging).length === 0, ls(staging).join(','));

	const fresh2 = await run('open', { url: base + '/', chat: A, report: true }); tab = fresh2.tab;
	r = await click('Make five');
	const notes = r.downloads ?? [];
	check('five at once: three are saved and two refused', notes.filter((n) => n.ok).length === 3 && notes.filter((n) => !n.ok && /already running/.test(n.refused)).length === 2, JSON.stringify(notes));

	// attribution: a tab belongs to the chat it was opened for; another chat's agent cannot even see it (C-386), so B opens its own
	const refusedB = await run('snapshot', { tab, chat: B, report: true });
	check('chat B\'s agent cannot drive chat A\'s tab', refusedB.ok === false && /is not open/.test(refusedB.error), JSON.stringify(refusedB));
	tab = (await run('open', { url: base + '/', chat: B, report: true })).tab;
	r = await click('Download csv', B);
	check('a tab opened for chat B saves into chat B', fs.existsSync(path.join(chatDl(B), 'report.csv')) && ls(chatDl(A)).filter((n) => n.startsWith('report')).length === 2);
	// no chat drove this tab: the app's own folder
	await run('openChat', { chat: null });
	const lone = await run('open', { url: base + '/' });
	// (a click sent to a tab that was only just shown can be lost, board C-366: the person would click again, so the spec retries)
	for (let attempt = 0; attempt < 3 && !fs.existsSync(path.join(DATA, 'browser-downloads', 'report.csv')); attempt++) {
		await run('click', { tab: lone.tab, ref: Number((await run('snapshot', { tab: lone.tab })).items.find((i) => i.includes('Download csv')).match(/^\[(\d+)\]/)[1]) });
		for (let k = 0; k < 24 && !fs.existsSync(path.join(DATA, 'browser-downloads', 'report.csv')); k++) await new Promise((r2) => setTimeout(r2, 250));
	}
	check('a tab no chat drove saves into the app folder the model cannot reach', fs.existsSync(path.join(DATA, 'browser-downloads', 'report.csv')), (await lines()).slice(-3).join(' | ') + ' active=' + JSON.stringify((await run('tabs')).active) + ' lone=' + lone.tab);

	// ---- the owner's rule (C-386): a download the PERSON starts goes to a chat only from that chat's FRONT tab; a tab behind, or a tab of a chat that is not on screen, is the app folder ----
	const own = await run('open', { url: base + '/?own=1', chat: A, report: true }); // a tab of chat A (A is not open: it waits, parked)
	const person = (url, page = '/?own=1') => downloadIn(app, base + page, base + url);
	const grew = async (count, was) => { for (let i = 0; i < 40 && count() === was; i++) await new Promise((q) => setTimeout(q, 250)); return count() > was; };
	const countA = () => ls(chatDl(A)).length;
	const appCount = () => fs.readdirSync(path.join(DATA, 'browser-downloads')).length;
	const C = 'chat-c', D = 'chat-d', E = 'chat-e';
	await run('openChat', { chat: A }); // A's tab is in front now
	let was = countA();
	await person('/csv');
	check('1: a download the person starts from the FRONT tab of the open chat A lands in chat A', await grew(countA, was));
	await run('openChat', { chat: C }); // A's tab is parked: chat C is on screen
	was = appCount();
	const wasA = countA();
	await person('/csv');
	check('1b: a download from A\'s parked tab goes to the app folder, not to A and not to the chat that is open (C)', await grew(appCount, was) && countA() === wasA && !fs.existsSync(path.join(chatDl(C), 'report.csv')));
	await run('openChat', { chat: D });
	tab = own.tab;
	r = await click('Download csv', A);
	check('2: a download an agent action of chat A causes lands in chat A, whatever is open', r.downloads?.[0]?.ok === true && countA() === wasA + 1 && !fs.existsSync(path.join(chatDl(D), 'report.csv')), JSON.stringify(r.downloads));
	// a tab BEHIND the one in front is nobody's, even in its own open chat
	await run('openChat', { chat: A });
	await run('open', { url: base + '/?behind=1', chat: A, report: true });
	await run('show-tab', { tab: own.tab });
	was = appCount();
	const wasA2 = countA();
	await person('/csv', '/?behind=1');
	check('2b: a download from a tab behind the one in front goes to the app folder, not to its chat', await grew(appCount, was) && countA() === wasA2);
	await run('openChat', { chat: null }); // a new chat that is not started yet
	const draftTab = await run('open', { url: base + '/?draft=1' });
	const before = appCount();
	await person('/csv', '/?draft=1');
	check('3/4: a tab of the new-chat page has no chat: the app folder', await (async () => { for (let i = 0; i < 40 && appCount() === before; i++) await new Promise((q) => setTimeout(q, 250)); return appCount() > before; })());
	await run('close', { tab: draftTab.tab });
	await run('openChat', { chat: E });
	const hidden = await run('open', { url: base + '/', hidden: true });
	await run('eval', { tab: hidden.tab, js: "window.location.href = '/csv'; 1" }); // not an agent call of any chat: nothing says whose it is
	await new Promise((q) => setTimeout(q, 2000));
	check('3: a hidden (scheduled) tab is nobody\'s, even with a chat open', !fs.existsSync(chatDl(E)) || ls(chatDl(E)).length === 0, ls(chatDl(E)).join(','));
	await run('close', { tab: hidden.tab });
	await run('openChat', { chat: null });

	const opened_ = await run('openChat', { chat: null });
	check('the downloads\' own action openChat is not refused as an unknown action, and a made-up one still is', opened_.ok === true && (await run('nope', { tab: 1 })).error === 'unknown action nope', JSON.stringify(opened_));
	const log = (await lines()).filter((l) => l.startsWith('download '));
	check('one log line per download, with no query string, token or address', log.length >= 10 && log.every((l) => /^download chat=\S+ host=\S+ name=.+ bytes=\d+ type=.+ outcome=\S+$/.test(l) && !/\?|zzz|secret|https?:/.test(l)), log.join('\n'));
	check('the sources file records the host', JSON.parse(fs.readFileSync(path.join(chatDl(A), '.sources.jsonl'), 'utf8').split('\n')[0]).host.startsWith('127.0.0.1'));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	server.close();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
