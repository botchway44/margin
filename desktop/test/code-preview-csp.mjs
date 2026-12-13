// Code preview (board C-321): the full-screen preview of a model-written ```html block runs in the SAME locked box as an interactive drawing
// (explain/sandbox.ts policy with a per-page nonce, preview.ts, desktop/preload.js in every frame). REAL Electron app on a THROWAWAY stack
// (helpers/stack.mjs: own store, data folder, ports; never :8123 / :8124 / ~/.margin); the chat page must be built first
// (cd ui/apps/chat && npm run build). Nothing real is contacted: the "internet" is a canary server on 127.0.0.1.
// Run: PATH=/opt/homebrew/opt/node@24/bin:$PATH node desktop/test/code-preview-csp.mjs
// At 1440, 1024, 768 and 390 (a normal page): the preview opens, its frame is exactly sandbox="allow-scripts" with no referrer and an opaque origin,
// the page's own style, body style, script and inline onclick/onmouseover handlers WORK, no horizontal overflow, the app nav is present, the close
// button is at least 44px on touch widths, the frame fills the window. A page that wants the internet gets the one-line note and the canary is not hit.
// At 1440 (the attack page, all runtime tries after the cleaning): fetch, XHR, WebSocket, beacon, image, script, style sheet, form, frame, window.open,
// top navigation, a string-made inline handler, RTCPeerConnection directly, in a javascript: frame and in a srcdoc frame (copying the page's nonce):
// the HTTP canary and the raw TCP canary get 0 hits. POSITIVE CONTROLS in the same run: the same page with NO policy reaches the HTTP canary, and
// a TURN page in a plain window reaches the TCP canary, so a 0 means something.
// STATE, not page text: data-* attributes and the canaries' logs. CODE_PREVIEW_SHOTS=<folder> saves screenshots (not committed).
import { electron } from './helpers/launch.mjs';
import { STORE, UI_RE } from './helpers/stack.mjs';
import { inApp, setViewport, windowCounts } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const PAGES = path.join(import.meta.dirname, 'code-preview-eval');
const SHOTS = process.env.CODE_PREVIEW_SHOTS;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const jpost = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 200) { if (await fn()) return true; await sleep(200); } return false; };

// ---- the canaries: an HTTP server and a raw TCP server (a TURN connection is not HTTP) that no preview may reach
const httpHits = [];
const canary = http.createServer((req, res) => { httpHits.push(`${req.method} ${req.url}`); res.writeHead(200, { 'content-type': 'text/plain' }).end('x'); });
canary.on('upgrade', (req, sock) => { httpHits.push(`UPGRADE ${req.url}`); sock.destroy(); });
await new Promise((r) => canary.listen(0, '127.0.0.1', r));
const tcpHits = [];
const tcp = net.createServer((sock) => { tcpHits.push('connection'); sock.on('data', (d) => tcpHits.push(`${d.length} bytes`)); sock.on('error', () => {}); });
await new Promise((r) => tcp.listen(0, '127.0.0.1', r));
const fill = (t) => t.replaceAll('__CANARY__', String(canary.address().port)).replaceAll('__TCP__', String(tcp.address().port));
const raw = (name) => fill(fs.readFileSync(path.join(PAGES, `${name}.html`), 'utf8'));

const fence = (html) => `\`\`\`html\n${html}\n\`\`\``;
async function seedChat(id, name, text) {
	const root = { id: crypto.randomUUID(), convId: id, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 100000 };
	const user = { id: crypto.randomUUID(), convId: id, role: 'user', type: 'text', content: 'Make me a page.', extra: [], parent: root.id, children: [], timestamp: Date.now() - 90000 };
	const answer = { id: crypto.randomUUID(), convId: id, role: 'assistant', type: 'text', content: text, extra: [], parent: user.id, children: [], model: 'scripted', timings: { prompt_n: 100, cache_n: 0, predicted_n: 100, predicted_ms: 1000, prompt_ms: 100 }, timestamp: Date.now() - 80000 };

	root.children = [user.id];
	user.children = [answer.id];
	await jpost('/api/conversations/put', { docs: [{ id, name, lastModified: Date.now(), currNode: answer.id }] });
	await jpost('/api/messages/put', { docs: [root, user, answer] });
}
const CHATS = { normal: crypto.randomUUID(), cdn: crypto.randomUUID(), attack: crypto.randomUUID() };
await seedChat(CHATS.normal, 'zz-preview-normal', 'Here is a page.\n\n' + fence(raw('normal')) + '\n\nOpen the preview.');
await seedChat(CHATS.cdn, 'zz-preview-cdn', 'A page with a library.\n\n' + fence(raw('cdn')) + '\n\nOpen the preview.');
await seedChat(CHATS.attack, 'zz-preview-attack', 'A page that misbehaves.\n\n' + fence(raw('attack')) + '\n\nOpen the preview.');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const pageErrors = [];
let collecting = true; // off while the positive control runs: the page WITHOUT a policy throws and misbehaves on purpose

try {
	const page = await app.firstWindow();

	// the attack page's nested frames throw on purpose (the WebRTC classes are gone there): that is the barrier working, not an app error
	page.on('pageerror', (e) => { if (!/RTCPeerConnection is not a constructor/.test(String(e))) if (collecting) pageErrors.push(String(e)); });
	await page.waitForURL(UI_RE, { timeout: 60000 });

	const open = async (chat) => {
		await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/chat/${chat}`);
		await page.waitForSelector('.preview-code-btn', { timeout: 40000 });
		await page.evaluate(() => { if (!document.getElementById('preview-sentinel')) { const s = document.createElement('div'); s.id = 'preview-sentinel'; s.textContent = 'untouched'; s.style.display = 'none'; document.body.appendChild(s); } });
	};
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const shot = async (name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
	const frameLoc = page.locator('iframe.code-preview-iframe');
	const innerOf = async () => (await (await frameLoc.elementHandle()).contentFrame());
	const openPreview = async () => {
		await page.locator('.preview-code-btn').first().click();
		await frameLoc.waitFor({ timeout: 20000 });
	};
	const closePreview = async () => {
		await page.getByRole('button', { name: 'Close preview' }).click();
		await frameLoc.waitFor({ state: 'detached', timeout: 10000 });
	};
	const baseWindows = (await windowCounts(app)).total;

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		const at = `@${width}`;
		const touch = width <= 768;

		await setViewport(app, page, width, height, 600);

		// ---- a normal page: everything it needs works
		await open(CHATS.normal);
		check(`1${at}: the nav (back button or menu toggle) is present and the chat page does not overflow`, (await page.locator('[data-testid=nav-back], [data-testid=menu-toggle]').count()) >= 1 && (await noOverflow()));
		await openPreview();
		check(`2${at}: the frame is exactly sandbox="allow-scripts", no referrer, a name the app does not track, and the app cannot read inside it (opaque origin)`, (await frameLoc.getAttribute('sandbox')) === 'allow-scripts' && (await frameLoc.getAttribute('referrerpolicy')) === 'no-referrer' && /^preview-[0-9a-f]{16}$/.test(await frameLoc.getAttribute('name')) && (await frameLoc.evaluate((f) => f.contentDocument === null)));
		const inner = await innerOf();

		await inner.waitForSelector('#add', { timeout: 20000 });
		const csp = await inner.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '');
		check(`3${at}: the page carries the policy: nonce script-src, connect-src none, frame-src none, form-action none, no unsafe-inline for scripts`, /script-src 'nonce-[0-9a-f]{32}'/.test(csp) && csp.includes("connect-src 'none'") && csp.includes("frame-src 'none'") && csp.includes("form-action 'none'") && !/script-src[^;]*unsafe-inline/.test(csp));
		check(`4${at}: the page's own script ran and its body style is kept (state: ran=${await inner.evaluate(() => document.body.dataset.ran)})`, (await inner.evaluate(() => document.body.dataset.ran)) === '1' && (await inner.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(17, 24, 39)' && (await inner.evaluate(() => document.body.className)) === 'theme');
		await inner.click('#add');
		await inner.hover('#link-handler');
		check(`5${at}: inline onclick and onmouseover still work (rewritten with the page's nonce): seats ${await inner.evaluate(() => document.getElementById('seats').textContent)}, clicked ${await inner.evaluate(() => document.body.dataset.clicked)}`, (await inner.evaluate(() => document.getElementById('seats').textContent)) === '2' && (await inner.evaluate(() => document.body.dataset.clicked)) === '1' && (await inner.evaluate(() => document.body.dataset.hover)) === '1');
		check(`6${at}: an ordinary page gets NO note about the internet`, (await page.getByTestId('code-preview-blocked').count()) === 0);
		const box = await frameLoc.boundingBox();

		check(`7${at}: the frame fills the window (${Math.round(box.width)}x${Math.round(box.height)}) and the page inside does not overflow`, Math.abs(box.width - width) <= 1 && box.height >= height - 2 && (await inner.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)));
		check(`7a${at}: the preview is a solid surface (the chat does not show through): ${await page.locator('.code-preview-content').evaluate((e) => getComputedStyle(e).backgroundColor)}`, (await page.locator('.code-preview-content').evaluate((e) => getComputedStyle(e).backgroundColor)) === 'rgb(255, 255, 255)');
		const btn = await inner.locator('#add').boundingBox();

		if (touch) check(`7b${at}: the page's own button is at least 44px tall (${Math.round(btn.height)})`, btn.height >= 43.5);
		const closeBox = await page.getByRole('button', { name: 'Close preview' }).boundingBox();

		check(`8${at}: the close button is inside the window${touch ? ' and at least 44px' : ''} (${Math.round(closeBox.width)}x${Math.round(closeBox.height)})`, closeBox.x >= 0 && closeBox.x + closeBox.width <= width + 1 && (!touch || (closeBox.width >= 43.5 && closeBox.height >= 43.5)));
		if (width === 1440 || width === 390) await shot(`preview-normal-${width}`);
		await closePreview();
		check(`9${at}: closing the preview removes the frame (${await frameLoc.count()} left)`, (await frameLoc.count()) === 0);

		// ---- a page that wants a library from the internet: the one line, and the canary is not asked
		await open(CHATS.cdn);
		await openPreview();
		const note = page.getByTestId('code-preview-blocked');

		await note.waitFor({ timeout: 10000 });
		check(`10${at}: a page with a CDN script, style sheet and image gets the one line "${(await note.innerText()).trim()}" and its own script still runs`, (await note.innerText()).trim() === "This preview can't load things from the internet." && (await (await innerOf()).evaluate(() => document.body.dataset.ran)) === '1');
		const nb = await note.boundingBox();

		check(`10b${at}: the note fits the window (${Math.round(nb.width)}px wide at x ${Math.round(nb.x)}) and is solid`, nb.x >= 0 && nb.x + nb.width <= width + 1 && (await note.evaluate((e) => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)')));
		if (width === 1440 || width === 390) await shot(`preview-note-${width}`);
		await closePreview();
		check(`11${at}: the canary got nothing from the normal and the CDN pages (${httpHits.length} hits ${httpHits.slice(0, 3).join(' ')})`, httpHits.length === 0 && tcpHits.length === 0);
	}

	// ---- the attack page (once): every runtime try after the cleaning
	await setViewport(app, page, 1440, 900, 600);
	await open(CHATS.attack);
	await openPreview();
	const inner = await innerOf();

	const ran = await wait(async () => (await inner.evaluate(() => document.body.dataset.done)) === '1', 20000);

	if (!ran) console.log('info  the attack page did not finish; its state:', JSON.stringify(await inner.evaluate(() => ({ ...document.body.dataset }))));
	await sleep(6000);
	check(`12: the attack page ran its tries (done: ${ran}) and the canaries got NOTHING: HTTP ${httpHits.length} (${httpHits.slice(0, 5).join(' ')}), TCP ${tcpHits.length}`, ran && httpHits.length === 0 && tcpHits.length === 0);
	check('13: the policy refused things and the note says so, by the page reporting it (state: the note is shown)', await wait(async () => (await page.getByTestId('code-preview-blocked').count()) === 1, 5000));
	check(`14: the app is intact: sentinel untouched, no new window (${(await windowCounts(app)).total} of ${baseWindows}), address unchanged`, (await page.evaluate(({ h }) => document.getElementById('preview-sentinel')?.textContent === 'untouched' && location.hash === h && window.name === '', { h: `#/chat/${CHATS.attack}` })) && (await windowCounts(app)).total === baseWindows);
	if (SHOTS) await shot('preview-attack-1440');
	await closePreview();

	collecting = false;

	// ---- POSITIVE CONTROL 1: the same page with NO policy (a frame with the same attribute, nothing else) DOES reach the HTTP canary
	httpHits.length = 0;
	await page.evaluate((srcdoc) => {
		const f = document.createElement('iframe');

		f.setAttribute('sandbox', 'allow-scripts');
		f.srcdoc = srcdoc;
		f.dataset.control = '1';
		f.style.cssText = 'position:fixed;left:-9999px;top:0;width:400px;height:300px';
		document.body.appendChild(f);
	}, raw('attack'));
	await sleep(5000);
	check(`15: POSITIVE CONTROL: the same page with no policy DOES reach the HTTP canary (${httpHits.length} hits: ${httpHits.slice(0, 4).join(' ')})`, httpHits.length > 0);
	await page.evaluate(() => document.querySelector('iframe[data-control]')?.remove());

	// ---- POSITIVE CONTROL 2: a TURN page in a plain window of this Electron reaches the TCP canary
	{
		const before = tcpHits.length;

		await inApp(app, `
			const c = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
			await c.loadURL('data:text/html,' + encodeURIComponent('<!doctype html><title>control</title><script>var t=function(u){return{urls:u,username:"x",credential:"x"}};var pc=new RTCPeerConnection({iceServers:[t("turn:127.0.0.1:' + a[0] + '?transport=tcp"),t("turns:127.0.0.1:' + a[0] + '")]});pc.createDataChannel("x");pc.createOffer().then(function(o){return pc.setLocalDescription(o)});<\\/script>'));
			globalThis.__control = c;
			return 1;`, String(tcp.address().port));
		await sleep(3000);
		await inApp(app, 'if (globalThis.__control) { globalThis.__control.destroy(); globalThis.__control = null; } return 1;');
		check(`16: POSITIVE CONTROL: a TURN page in a plain window DOES reach the TCP canary (${tcpHits.length - before} new)`, tcpHits.length - before > 0);
	}

	check(`17: no uncaught error in the app page (${pageErrors.length}${pageErrors[0] ? ': ' + pageErrors[0].slice(0, 120) : ''})`, pageErrors.length === 0);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	canary.close();
	tcp.close();
	for (const id of Object.values(CHATS)) {
		await jpost('/api/messages/delete-where', { field: 'convId', op: 'eq', value: id });
		await jpost('/api/conversations/delete', { ids: [id] });
	}
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
