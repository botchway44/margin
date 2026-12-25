// C-422 Slice 2: "Let the browsers open local addresses". REAL Electron app, THROWAWAY store (its own port and folder: the app reads the folder the store writes its
// local-access mirror to, as the real app and store share ~/.margin), LOCAL fixture servers on free ports (never a real site).
//
//   Fresh profile (C-510): every switch is OFF in the mirror; the spec then saves the six on through the store's settings route, as a person would.
//   Browser: with the switch saved ON (the store's mirror says so); the model opens a local page, which loads local subresources and calls a second local server;
//            Margin's own port (the store's), cloud metadata, 0.0.0.0 and file: are refused with the switch ON; a job tab gets none; the person's panel address opens;
//            a flip OFF through the store's own settings route (POST /api/prefs) refuses at once with the Settings text, and ON again opens (no restart).
//   Settings, at 1440 / 1024 / 768 / 390: the "This is my own Mac" group is on Settings > Tools with its warning line, six switches, no horizontal overflow, the right nav,
//            and 44px rows on touch widths; a switch changed there reaches the store's mirror.
// Not here (covered by test/local-access.test.js and store/tests/sandbox/test_egress_local.py, because a PUBLIC page cannot be served without a real site): a public page's local fetch,
// image, frame, link and redirect, and a request with no tab.
// Built page first:  (cd ui/apps/chat && npm run build)   Run: node test/local-access.mjs   (one spec at a time)
import { navKind, navOk } from './helpers/nav.mjs';
import { launch, mockServer, READ_FILE_TOOL, realReadFile, startRig, WIDTHS, wait } from './support/rig.mjs';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';

const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
const freePort = () => new Promise((resolve) => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });

// ---- the fixtures: a local "dev app" on port A that calls a local API on port B ---------------------------------------------------------------------------------
const hitsB = { api: 0, pixel: 0 };
const api = http.createServer((req, res) => {
	const url = new URL(req.url, 'http://x');
	if (url.pathname === '/pixel') hitsB.pixel++;
	else hitsB.api++;
	res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('pong');
}).listen(0, '127.0.0.1');
await new Promise((r) => api.once('listening', r));
const portB = api.address().port;
const turnConnections = { n: 0 }; // a local TCP listener: WebRTC's TURN-over-TCP socket must never reach it, even from a page that is itself local
const turn = net.createServer((sock) => { turnConnections.n++; sock.destroy(); }).listen(0, '127.0.0.1');
await new Promise((r) => turn.once('listening', r));
const turnPort = turn.address().port;
const appServer = http.createServer((req, res) => {
	const where = new URL(req.url, 'http://x').pathname; // (a second request on a kept-alive connection reaches the server in absolute form: the proxy pipes it on)
	if (where === '/redir') return res.writeHead(302, { location: '/final' }).end();
	if (where === '/final') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Final</title>final');
	res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Local A</title><body>local app<img src="http://127.0.0.1:${portB}/pixel">
<script>fetch('http://127.0.0.1:${portB}/api').then((r) => r.text()).then((t) => (window.__api = t)).catch((e) => (window.__api = 'failed: ' + e));</script>`);
}).listen(0, '127.0.0.1');
await new Promise((r) => appServer.once('listening', r));
const portA = appServer.address().port;
const local = (host, port, p = '/') => `http://${host}:${port}${p}`;

const rig = await startRig({ storePort: await freePort(), uiPort: await freePort(), name: 'local-access' });
const storePort = Number(new URL(rig.STORE).port);
const mirror = path.join(rig.tmp, 'local-access', 'state.json');
const switches = () => { try { return JSON.parse(fs.readFileSync(mirror, 'utf8')).switches; } catch { return null; } };
const ports = () => { try { return JSON.parse(fs.readFileSync(mirror, 'utf8')).ports; } catch { return []; } };
const { app, page, size, noOverflow } = await launch(rig, [], { MARGIN_DATA_DIR: rig.tmp });
await mockServer(page, { tools: [READ_FILE_TOOL], modelReply: () => ({ text: 'ok' }), toolServer: realReadFile }); // a tool list turns the agentic settings (Tools) on
const run = (action, args = {}) => app.evaluate((_, [a, b]) => global.__desktop.agentBrowser.run(a, b), [action, args]);
const model = (action, args = {}) => run(action, { report: true, chat: 'e2e', ...args });
const SIX_ON = { ownMacBrowserLocal: true, ownMacShellLocal: true, ownMacShellSockets: true, ownMacShellLaunch: true, ownMacShellAppleEvents: true, ownMacShellLongRuns: true };
const setConfig = (config) => rig.post('/api/prefs', { key: 'Margin.config', value: JSON.stringify(config) });

try {
	// the page writes its settings file on its first load: until Margin.config is in it the store reads "no config" as all off (fail closed), so wait for it
	await wait(async () => (await rig.get('/api/prefs')).items['Margin.config'] !== undefined && switches() !== null, 30000);
	check('0a: a fresh profile has every switch OFF in the mirror (C-510)', Object.values(switches() ?? { x: true }).length === 7 && Object.values(switches()).every((v) => v === false), JSON.stringify(switches()));
	await setConfig({ ...JSON.parse((await rig.get('/api/prefs')).items['Margin.config'] ?? '{}'), ...SIX_ON }); // the person turns the six on in settings
	await wait(async () => switches()?.browser_local === true && switches()?.shell_local === true, 30000);
	check('0b: the seventh switch (third-party frames in local pages) stays OFF while the other six are on', switches()?.third_party_frames === false && switches()?.shell_local === true);
	check('0: the store wrote the mirror at start, the browsers\' switch is on once saved on, and the store\'s own port is listed', switches()?.browser_local === true && ports().includes(storePort) && ports().includes(8123) && ports().includes(8124));

	// ---- the model opens a local page (switch on) ----
	const opened = await model('open', { url: local('127.0.0.1', portA), hidden: false });
	check('1a: the model opens a local page', opened.ok === true, JSON.stringify(opened));
	const tab = opened.tab;
	const title = await model('eval', { tab, js: 'document.title' });
	check('1b: and reads it', title.ok && title.result === 'Local A', JSON.stringify(title));
	check('1c: its own subresource from another local port loaded (an image)', await wait(async () => hitsB.pixel > 0, 8000));
	const rtc = await model('eval', { tab, js: "typeof RTCPeerConnection + ',' + typeof webkitRTCPeerConnection" });
	check('1c2: WebRTC is gone from the page (a TURN server over TCP would reach a local port through the proxy)', rtc.ok && rtc.result === 'undefined,undefined', JSON.stringify(rtc));
	const framed = await model('eval', { tab, js: "(() => { const f = document.createElement('iframe'); f.srcdoc = '<p>x</p>'; document.body.appendChild(f); return new Promise((r) => setTimeout(() => r(typeof f.contentWindow.RTCPeerConnection), 800)); })()" });
	check('1c3: and from a frame the page makes', framed.ok && framed.result === 'undefined', JSON.stringify(framed));
	const called = await wait(async () => { const r = await model('eval', { tab, js: 'window.__api' }); return r.ok && r.result !== 'undefined' ? r.result : null; }, 8000);
	check('1d: and it called the local API on that port (fetch, through the proxy)', called === 'pong' && hitsB.api > 0, String(called));
	check('1e: also with the other ways of writing 127.0.0.1 and with localhost', await (async () => { for (const h of ['127.1', 'localhost', '0x7f.1']) if ((await model('open', { url: local(h, portA), hidden: false })).ok !== true) return false; return true; })());

	const redirected = await model('open', { url: local('127.0.0.1', portA, '/redir'), hidden: false });
	const landed = redirected.ok ? await model('eval', { tab: redirected.tab, js: "document.title + ' ' + location.href" }) : redirected;
	check('1f: a redirect the model\'s own local navigation makes is followed (B-R1: the approved navigation\'s own hops)', redirected.ok === true && /^Final /.test(String(landed.result)), JSON.stringify(landed));
	// B-R3: a frame the page makes SYNCHRONOUSLY, and a sandboxed one, may still have RTCPeerConnection: the proxy refuses the TURN socket because it has no User-Agent
	const turnScript = (frame) => `new Promise((res) => { ${frame}; const pc = new f.contentWindow.RTCPeerConnection({ iceServers: [{ urls: 'turn:127.0.0.1:${turnPort}?transport=tcp', username: 'u', credential: 'c' }] }); pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o)); setTimeout(() => res('done'), 4000); })`;
	const rtcA = await model('eval', { tab, js: turnScript("const f = document.createElement('iframe'); document.body.appendChild(f)") });
	const rtcB = await model('eval', { tab, js: turnScript("const f = document.createElement('iframe'); f.srcdoc = '<p>x</p>'; document.body.appendChild(f)") });
	check('1g: WebRTC TURN over TCP from a synchronous about:blank frame never reaches a local listener (even from a local page)', rtcA.ok && turnConnections.n === 0, `${JSON.stringify(rtcA)} connections=${turnConnections.n}`);
	check('1h: nor from a srcdoc frame', rtcB.ok !== undefined && turnConnections.n === 0, `${JSON.stringify(rtcB)} connections=${turnConnections.n}`);
	const plain = await model('eval', { tab, js: `fetch('http://127.0.0.1:${turnPort}/', { mode: 'no-cors' }).then(() => 'x').catch(() => 'y')` });
	check('1i: positive control: a plain fetch to the same listener from the same page does connect', plain.ok && (await wait(async () => turnConnections.n > 0, 5000)), JSON.stringify(plain));

	// ---- always closed ----
	const own = await model('open', { url: local('127.0.0.1', storePort, '/api/ui-token'), hidden: false });
	check('2a: Margin\'s own port (this store\'s) is refused with the switch on, with the plain text', own.ok === false && /one of Margin's own ports/.test(own.error), JSON.stringify(own));
	for (const [name, url] of [['8123 (the app)', local('127.0.0.1', 8123)], ['8124 (the store) on localhost', local('localhost', 8124)], ['the proxy-style IPv6 form of 8124', local('[::1]', 8124)], ['6026 (the trace viewer)', local('127.0.0.1', 6026)]]) {
		const r = await model('open', { url, hidden: false });
		check(`2b: ${name} is refused`, r.ok === false && /Margin's own ports/.test(r.error), JSON.stringify(r));
	}
	for (const [name, url] of [['cloud metadata', 'http://169.254.169.254/latest/meta-data/'], ['0.0.0.0', local('0.0.0.0', portA)], ['100.64/10 (NetBird)', 'http://100.108.1.1/'], ['IPv6 metadata', 'http://[fd00:ec2::254]/']]) {
		const r = await model('open', { url, hidden: false });
		check(`2c: ${name} never opens`, r.ok === false && /never opens here/.test(r.error), JSON.stringify(r));
	}
	for (const url of ['file:///etc/hosts', 'chrome://version', 'view-source:http://127.0.0.1/', 'javascript:alert(1)']) {
		const r = await model('open', { url, hidden: false });
		check(`2d: ${url} is refused`, r.ok === false && /not a web address/.test(r.error), JSON.stringify(r));
	}
	const job = await run('open', { url: local('127.0.0.1', portA), hidden: true });
	check('3: a scheduled job\'s tab gets nothing local even with the switch on, with a text of its own', job.ok === false && /scheduled runs never open local addresses/.test(job.error) && !/Settings/.test(job.error), JSON.stringify(job));

	// ---- the person ----
	const went = await run('go', { url: local('127.0.0.1', portA, '/?person') });
	check('4a: the person\'s panel address opens a local page', went.ok === true, JSON.stringify(went));
	const wentOwn = await run('go', { url: local('127.0.0.1', 8124) });
	check('4b: and the person cannot open Margin\'s own port either', wentOwn.ok === false && /Margin's own ports/.test(wentOwn.error), JSON.stringify(wentOwn));

	// ---- a flip, live, through the store's own settings route ----
	await setConfig({ ownMacBrowserLocal: false });
	check('5a: the store rewrote the mirror', await wait(async () => switches()?.browser_local === false, 8000));
	const off = await model('open', { url: local('127.0.0.1', portA), hidden: false });
	check('5b: switched off, the model\'s open says why and where to turn it on', off.ok === false && /Settings > Tools > This is my own Mac/.test(off.error) && /local addresses are off/.test(off.error), JSON.stringify(off));
	const offGo = await run('go', { url: local('127.0.0.1', portA) });
	check('5c: and so does the person\'s panel address', offGo.ok === false && /Settings > Tools > This is my own Mac/.test(offGo.error), JSON.stringify(offGo));
	const reload = await model('goto', { tab, url: local('127.0.0.1', portA, '/again') });
	check('5d: and a tab already on a local page cannot go to another local address', reload.ok === false, JSON.stringify(reload));
	await setConfig({ ownMacBrowserLocal: true });
	check('5e: turned back on it opens again, with no restart', (await wait(async () => switches()?.browser_local === true, 8000)) && (await wait(async () => (await model('open', { url: local('127.0.0.1', portA), hidden: false })).ok === true, 8000)));
	await setConfig({ ownMacBrowserLocal: 'true' });
	check('5f: a value that is not a boolean counts as off', await wait(async () => switches()?.browser_local === false, 8000));
	await setConfig({});
	check('5g: a switch that is missing takes the default (off)', await wait(async () => switches()?.browser_local === false, 8000));
	await setConfig(SIX_ON); // on again for the settings page checks below
	await wait(async () => switches()?.browser_local === true && switches()?.shell_local === true, 8000);

	// ---- the settings group at four widths ----
	await page.evaluate(() => { location.hash = '#/settings?section=tools'; location.reload(); });
	await page.getByTestId('own-mac').waitFor({ timeout: 30000 });
	for (const width of WIDTHS) {
		await size(width, 900);
		await page.reload(); // the app lays itself out for the width it starts at (its sidebar is open or closed by it)
		await page.getByTestId('own-mac').waitFor({ timeout: 30000 });
		await page.waitForTimeout(500);
		const tag = `@${width}`;
		const group = page.getByTestId('own-mac');
		await group.scrollIntoViewIfNeeded();
		check(`6a${tag}: the group has the warning line and ${7} switches`, /best-effort/.test(await page.getByTestId('own-mac-warning').innerText()) && (await group.locator('button[role=checkbox]').count()) === 7);
		check(`6b${tag}: no horizontal overflow`, await noOverflow());
		check(`6c${tag}: the right nav is there`, navOk(await navKind(page), width));
		const rows = await group.locator('label').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
		check(`6d${tag}: every row is at least 44px tall at every width (smallest ${Math.min(...rows)})`, rows.length === 7 && rows.every((h) => h >= 44));
		const box = await group.evaluate((e) => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), client: document.documentElement.clientWidth }; });
		check(`6e${tag}: the group fits the screen (${box.left}..${box.right} of ${box.client})`, box.left >= 0 && box.right <= box.client);
	}
	await size(1440, 900);
	await page.reload();
	await page.getByTestId('own-mac').waitFor({ timeout: 30000 });
	await page.getByTestId('own-mac-ownMacShellLocal').click();
	check('7: a switch turned off on the page reaches the store\'s mirror', await wait(async () => switches()?.shell_local === false, 10000));
	await page.getByTestId('own-mac-ownMacShellLocal').click();
	check('7b: and on again', await wait(async () => switches()?.shell_local === true, 10000));
	// ---- the Home note ----
	const noteSeen = async () => JSON.parse((await rig.get('/api/prefs')).items['Margin.config'] ?? '{}').ownMacNoteSeen === true;
	const config = async () => JSON.parse((await rig.get('/api/prefs')).items['Margin.config'] ?? '{}');
	await setConfig({ ...(await config()), ownMacNoteSeen: false });
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.getByTestId('own-mac-note').waitFor({ timeout: 30000 });
	check('8a: the Home note shows after the upgrade, says the file limits are best-effort and links to Settings', /best-effort/.test(await page.getByTestId('own-mac-note').innerText()) && (await page.getByTestId('own-mac-note-open').count()) === 1);
	await page.getByTestId('own-mac-note-close').click();
	check('8b: closing the note sets ownMacNoteSeen for good and hides it', (await wait(noteSeen, 8000)) && (await page.getByTestId('own-mac-note').count()) === 0);
	await setConfig({ ...(await config()), ownMacNoteSeen: false });
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.getByTestId('own-mac-note').waitFor({ timeout: 30000 });
	await page.getByTestId('own-mac-note-open').click();
	await page.getByTestId('own-mac').waitFor({ timeout: 30000 });
	check('8c: its Settings button opens Settings > Tools at the group, and counts as seen', page.url().includes('section=tools') && (await wait(noteSeen, 8000)));

	// (The phone's sheet, SettingsSheetTools.svelte, has the same six rows from the same list; this Electron window at 390 reaches Settings as the page above, which the 390 checks of check 6 cover. The sheet itself is not driven here.)
} catch (error) {
	console.log('FAIL', error);
	if (process.env.DEBUG_E2E) console.log('        prefs keys:', JSON.stringify(Object.keys((await rig.get('/api/prefs').catch(() => ({ items: {} }))).items)), 'mirror:', JSON.stringify(switches()));
	if (process.env.DEBUG_E2E) console.log('        page:', page.url(), (await page.locator('body').innerText().catch(() => '')).slice(0, 600).replace(/\s+/g, ' '));
	results.push(false);
} finally {
	await app.close().catch(() => {});
	await rig.stop().catch(() => {}); // (the rig removes its folder while the store is still closing it: not this spec's business)
	api.close();
	appServer.close();
	turn.close();
	console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
