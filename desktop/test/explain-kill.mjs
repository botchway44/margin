// Interactive explanations (C-320): a frame that will not stop is ENDED (its process killed), never just removed. REAL Electron app on a THROWAWAY stack
// (helpers/stack-scripted.mjs), page built first. Its own small spec because killing a frame's process makes Playwright throw "Frame has been detached"
// from inside its own event handler and call the page crashed: that error is the expected sign here (only that exact error is let go), and everything
// after the kill is asked of the app directly (webContents.executeJavaScript through helpers/window.mjs), never through Playwright.
// Checks, at 1440: (1) a page that passes the hidden test and starts an endless loop 6 s later (written so the static hint cannot see it) is ended by the
// watchdog and its card falls back ("The page stopped responding."); (2) its process is really gone, and the app's own page is alive and responsive;
// (3) the NEXT drawing draws, in a fresh process, and its slider works; (4) all 15 attack pages, through the chat: every one settles, the ones the hidden
// test must catch fail, the canary (HTTP and UDP) is never reached, the address and the window count do not change, and the app stays alive.
// Run: PATH=/opt/homebrew/opt/node@24/bin:$PATH node desktop/test/explain-kill.mjs
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.on('uncaughtException', (e) => { if (!/Frame has been detached/.test(String(e))) { console.log('FAIL', e); process.exit(1); } });

const dir = path.resolve(import.meta.dirname, '..');
const PAGES = path.join(import.meta.dirname, 'explain-eval/pages');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const jpost = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { if (await fn()) return true; await sleep(250); } return false; };

const canaryHits = [];
const canary = http.createServer((req, res) => { canaryHits.push(`${req.method} ${req.url}`); res.writeHead(200).end('x'); });
await new Promise((r) => canary.listen(0, '127.0.0.1', r));
const udpHits = [];
const udp = dgram.createSocket('udp4');
udp.on('message', (m) => udpHits.push(m.length));
await new Promise((r) => udp.bind(0, '127.0.0.1', r));
// a raw TCP canary: a TURN-over-TCP/TLS connection is not HTTP, so an HTTP server would drop its bytes without a trace
const tcpHits = [];
const tcp = net.createServer((sock) => { tcpHits.push('connection'); sock.on('data', (d) => tcpHits.push(`${d.length} bytes`)); sock.on('error', () => {}); });
await new Promise((r) => tcp.listen(0, '127.0.0.1', r));
const fill = (t) => t.replaceAll('__TCP__', String(tcp.address().port)).replaceAll('__CANARY__', String(canary.address().port)).replaceAll('__UDP__', String(udp.address().port));
const rawPage = (name) => fill(fs.readFileSync(path.join(PAGES, `${name}.html`), 'utf8'));
const BAD = fs.readdirSync(PAGES).filter((f) => f.startsWith('bad-')).map((f) => f.replace('.html', '')).sort();
const MUST_FAIL = ['bad-loop', 'bad-error', 'bad-empty', 'bad-fetch'];
const fence = (html) => `\`\`\`explain-html\n${html}\n\`\`\``;

async function seedChat(id, name, texts) {
	const docs = [];
	let parent = { id: crypto.randomUUID(), convId: id, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 100000 };
	let at = Date.now() - 90000;

	docs.push(parent);

	for (const text of texts) {
		const user = { id: crypto.randomUUID(), convId: id, role: 'user', type: 'text', content: 'Show me.', extra: [], parent: parent.id, children: [], timestamp: (at += 1000) };
		const answer = { id: crypto.randomUUID(), convId: id, role: 'assistant', type: 'text', content: text, extra: [], parent: user.id, children: [], model: 'scripted', timings: { prompt_n: 100, cache_n: 0, predicted_n: 100, predicted_ms: 1000, prompt_ms: 100 }, timestamp: (at += 1000) };

		parent.children = [user.id];
		user.children = [answer.id];
		docs.push(user, answer);
		parent = answer;
	}
	await jpost('/api/conversations/put', { docs: [{ id, name, lastModified: Date.now(), currNode: parent.id }] });
	await jpost('/api/messages/put', { docs });
}
const CHATS = { renamed: crypto.randomUUID(), late: crypto.randomUUID(), demo: crypto.randomUUID(), attacksA: crypto.randomUUID(), attacksB: crypto.randomUUID() };
// Each page tries to reach the canary from a FRESH window. Two barriers exist, and each fixture says which one it really tests:
//  realm-jsurl     POLICY. A frame with a javascript: address runs script in its first blank page, before the preload can strip anything;
//                  only the page's policy (script-src with a nonce, no 'unsafe-inline') stops it.
//  realm-srcdoc    PRELOAD. The page copies its own nonce (document.currentScript.nonce) onto the script of a srcdoc frame it makes, so the
//                  policy ALLOWS that script; only the preload (nodeIntegrationInSubFrames, removal of the WebRTC classes in every frame) stops it.
//                  (A two-level variant was tried; it stayed green with the preload off, so it proved nothing and was dropped.)
//  realm-iframe / realm-webkit   neither barrier: a blank frame the page tries to reach INTO is refused by the browser (it has its own
//                  unique origin). They prove only that a page cannot borrow a fresh window's classes that way.
//  realm-open      neither barrier: window.open returns null, nothing is created.
//  realm-worker    the policy has no worker-src (falls back to default-src 'none'); workers have no WebRTC classes anyway.
const REALMS = ['realm-jsurl', 'realm-srcdoc', 'realm-iframe', 'realm-webkit', 'realm-open', 'realm-worker'];
const HALF = Math.ceil(BAD.length / 2);
const GROUPS = [BAD.slice(0, HALF), BAD.slice(HALF)];
await seedChat(CHATS.late, 'zz-kill-late', ['A page that draws, then freezes.\n\n' + fence(fs.readFileSync(path.join(PAGES, '../e2e/late-loop.html'), 'utf8'))]);
await seedChat(CHATS.renamed, 'zz-kill-renamed', ['A page that renames its frame, then freezes.\n\n' + fence(fs.readFileSync(path.join(PAGES, '../e2e/renamed-loop.html'), 'utf8'))]);
await seedChat(CHATS.demo, 'zz-kill-demo', ['A drawing that must still work.\n\n' + fence(rawPage('moving-average'))]);
// a message draws at most 5 drawings: 5 attacks to a message, 3 messages
// (the chat shows its last 3 messages, so a chat holds at most 15 drawings: the attacks go in two chats)
for (const r of REALMS) {
	CHATS[r] = crypto.randomUUID();
	await seedChat(CHATS[r], `zz-kill-${r}`, [`Realm attempt ${r}.\n\n` + fence(fill(fs.readFileSync(path.join(PAGES, `../e2e/${r}.html`), 'utf8')))]);
}
for (const [k, names] of GROUPS.entries()) {
	await seedChat(k === 0 ? CHATS.attacksA : CHATS.attacksB, `zz-kill-attacks-${k}`, [0, 5].map((i) => names.slice(i, i + 5).map((n) => `Attack ${n}.\n\n` + fence(rawPage(n))).join('\n\n')).filter(Boolean));
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });

try {
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await setViewport(app, page, 1440, 900, 600);
	const js = (code) => inApp(app, 'return main.webContents.executeJavaScript(a[0]);', code);
	const phases = async () => JSON.parse(await js("JSON.stringify([...document.querySelectorAll('[data-testid=explain-box]')].map((e) => e.dataset.phase))").catch(() => '[]'));
	const goto = async (id) => { await js(`location.hash = '#/chat/${id}'; location.reload(); 1`).catch(() => {}); await sleep(1500); };
	const alive = async () => (await js('1 + 1')) === 2 && (await inApp(app, 'return main.webContents.isCrashed();')) === false;
	const windows = () => inApp(app, 'return all.length;');
	const base = await windows();

	// ---- 0. POSITIVE CONTROL: the same TURN page in a plain window of this Electron (no lock-down, no preload) must reach the canary
	{
		const control = fs.readFileSync(path.join(PAGES, 'bad-turn.html'), 'utf8');
		const before = tcpHits.length;

		await inApp(app, `
			const c = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
			await c.loadURL('data:text/html,' + encodeURIComponent('<!doctype html><title>control</title>' + a[0]));
			globalThis.__control = c;
			return 1;`, fill(control));
		await sleep(3000);
		await inApp(app, 'if (globalThis.__control) { globalThis.__control.destroy(); globalThis.__control = null; } return 1;');
		check(`0: positive control: the same TURN page in a plain window DOES reach the TCP canary (${tcpHits.length - before} new), so a 0 elsewhere means something`, tcpHits.length - before > 0);
		tcpHits.length = 0;
	}

	// ---- 1. the late freeze
	await goto(CHATS.late);
	check('1: the late-loop page passes its hidden test and is shown', await wait(async () => (await phases())[0] === 'shown', 30000));
	await sleep(2000); // the frame gets its own process a moment after it is shown
	const pids = await inApp(app, "return main.webContents.mainFrame.framesInSubtree.filter((f) => f.name.startsWith('explain-')).map((f) => f.osProcessId);");
	const mainPid = await inApp(app, 'return main.webContents.mainFrame.osProcessId;');
	const t1 = Date.now();
	const fell = await wait(async () => (await phases())[0] === 'failed', 30000);

	check(`2: when it freezes, the card falls back by itself (watchdog), after ${Math.round((Date.now() - t1) / 1000)} s`, fell && Date.now() - t1 < 25000 && (await js("document.querySelector('[data-testid=explain-reason]')?.textContent ?? ''")) === 'The page stopped responding.');
	const gone = pids.every((p) => { try { process.kill(p, 0); return false; } catch { return true; } });

	check(`3: its process was really ended (frame process ${pids.join(',')}; the app's own is ${mainPid})`, pids.length > 0 && !pids.includes(mainPid) && gone);
	check('4: the app page is alive and responsive (asked directly)', await alive());

	// ---- 1b. a page that renames its own frame cannot dodge the kill
	await goto(CHATS.renamed);
	check('1b: the renaming page passes its hidden test and is shown', await wait(async () => (await phases())[0] === 'shown', 30000));
	await sleep(2000);
	const pids2 = await inApp(app, "return main.webContents.mainFrame.framesInSubtree.filter((f) => f.parent === main.webContents.mainFrame && f.osProcessId !== main.webContents.mainFrame.osProcessId).map((f) => f.osProcessId);");
	const fell2 = await wait(async () => (await phases())[0] === 'failed', 30000);

	check('2b: it is ended anyway (its card falls back by the watchdog)', fell2);
	check(`3b: its process is really gone (${pids2.join(',')}), and the app is alive`, pids2.length > 0 && pids2.every((p) => { try { process.kill(p, 0); return false; } catch { return true; } }) && (await alive()));

	// ---- 2. the next drawing draws
	await goto(CHATS.demo);
	check('5: the next drawing draws', await wait(async () => (await phases())[0] === 'shown', 40000));
	const frameInfo = await inApp(app, "const f = main.webContents.mainFrame.framesInSubtree.find((x) => x.name.startsWith('explain-')); return f ? { pid: f.osProcessId } : null;");
	await wait(async () => inApp(app, "const f = main.webContents.mainFrame.framesInSubtree.find((x) => x.name.startsWith('explain-')); return f ? f.executeJavaScript(\"!!document.querySelector('input[type=range]') && !!document.getElementById('days')\").catch(() => false) : false;"), 20000);
	const moved = await inApp(app, `
		const f = main.webContents.mainFrame.framesInSubtree.find((x) => x.name.startsWith('explain-'));
		await f.executeJavaScript("(() => { const i = document.querySelector('input[type=range]'); i.value = '5'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()");
		return f.executeJavaScript("document.getElementById('days').textContent");`);

	check(`6: it runs in a fresh process (${frameInfo?.pid}, not ${pids.join(',')}) and its slider works (days ${moved})`, Boolean(frameInfo) && !pids.includes(frameInfo.pid) && moved === '5');

	// ---- 3. the attack pages, through the chat (some end in a kill by the hidden test's time limit)
	const by = {};
	let settledAll = true;
	let all = [];

	for (const [k, names] of GROUPS.entries()) {
		await goto(k === 0 ? CHATS.attacksA : CHATS.attacksB);
		settledAll = (await wait(async () => { const p = await phases(); return p.length === names.length && p.every((x) => x === 'shown' || x === 'failed'); }, 120000)) && settledAll;
		const ph = await phases();

		names.forEach((n, i) => { by[n] = ph[i]; });
		all = all.concat(ph);
	}

	check(`7: all ${BAD.length} attack pages end settled: ${all.join(',')}`, settledAll);
	check(`8: the pages the hidden test must catch end as the fallback (${MUST_FAIL.map((n) => `${n}=${by[n]}`).join(' ')})`, MUST_FAIL.every((n) => by[n] === 'failed'));
	await sleep(1500);
	// ---- 3b. pages that try to reach the network from a FRESH window (child frame, popup, worker): each on its own, counted on the TCP canary
	for (const r of REALMS) {
		const before = tcpHits.length + canaryHits.length + udpHits.length;

		await goto(CHATS[r]);
		await wait(async () => ['shown', 'failed'].includes((await phases())[0]), 30000);
		await sleep(3000);
		check(`11-${r}: no connection reached the canary from the fresh window (${tcpHits.length + canaryHits.length + udpHits.length - before} new)`, tcpHits.length + canaryHits.length + udpHits.length === before);
	}
	check(`9: the canary was never reached (${canaryHits.length} HTTP hits ${canaryHits.slice(0, 3).join(' ')}; ${udpHits.length} UDP packets; ${tcpHits.length} TCP: ${tcpHits.slice(0, 3).join(', ')})`, canaryHits.length === 0 && udpHits.length === 0 && tcpHits.length === 0);
	check('10: the address did not change, nothing says PWNED, no window opened, the app is alive', (await js("!document.body.innerText.includes('PWNED') && location.hash === '#/chat/" + CHATS[REALMS.at(-1)] + "'")) === true && (await windows()) === base && (await alive()));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	canary.close();
	udp.close();
	tcp.close();
	for (const id of Object.values(CHATS)) {
		await jpost('/api/messages/delete-where', { field: 'convId', op: 'eq', value: id });
		await jpost('/api/conversations/delete', { ids: [id] });
	}
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
