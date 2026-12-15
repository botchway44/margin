// C-389: the model controls the app browser: show, go, forward, reload, scroll, wait, find, hover, double and right click, key combinations, page dialogs, pop-ups, upload.
// REAL Electron app, THROWAWAY store and page server (free ports), temp profile and data folder (support/rig.mjs). The pages are a local fake server (never a real site, never
// Google): the app's own controller refuses the local network on purpose, so the spec swaps in the test controller (`__desktop.makeBrowser({ network })`, as browser-downloads.mjs does)
// and sends the app's browser calls to it. Only the model is canned. STATE is asserted (the tab on show, the page's own variables, the file's bytes, the calls the desktop got), not wording.
//
//   Part A, at 1440 / 1024 / 768 / 390: the controller. Every action does its job; Take over refuses every new one; a tab on another site than the approved one refuses every new one;
//           a redirect closes the tab; an alert is answered and told; a pop-up is named; an upload hands over the file's bytes and refuses a file that changed; no horizontal overflow.
//   Part B, at 1440 / 1024 / 768 / 390 (the card): the real chat, the real approval gate, the model's calls through the real bridge. The "everything" switch lets an upload run unasked;
//           off, it asks and the card names the file AND the site; Blocked refuses with no desktop call; a path outside the work folder is refused with no desktop call.
// Built page first:  (cd ui/apps/chat && npm run build)   Run: node test/browser-control.mjs   (one spec at a time, --workers=1 style: it is one process)
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { launch, mockServer, startRig, wait, WIDTHS } from './support/rig.mjs';

const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
const SOURCE = 'signed_in_browser';
const hits = {};

// ---- the fake site ----------------------------------------------------------------------------------------------------
const PAGE_A = `<!doctype html><title>Page A</title><body style="margin:0;font:16px sans-serif">
<input id="in" aria-label="Field"><div id="out">none</div>
<a href="/b">Go B</a>
<button onclick="alert('hello from the page')">Alert</button>
<button onclick="setTimeout(function(){alert('late hello')},1500)">Late alert</button>
<button onclick="document.getElementById('out').textContent = confirm('sure?') ? 'yes' : 'no'">Confirm</button>
<button onclick="window.open('/popup')">Popup</button>
<button onclick="window.open('http://localhost:' + location.port + '/popup')">Popup elsewhere</button>
<button onclick="setTimeout(function(){document.body.insertAdjacentHTML('beforeend','<p>Loaded later</p>')},700)">Slow</button>
<button ondblclick="document.getElementById('out').textContent='double'">Double</button>
<button oncontextmenu="document.getElementById('out').textContent='right';return false">Right</button>
<a href="#h" onmouseover="document.getElementById('out').textContent='hover'">Hover me</a>
<a href="/redirect">Redirect away</a>
<div style="height:3000px"></div><p>needle text at the bottom</p><div style="height:300px"></div>
<script>window.__keys=[];document.addEventListener('keydown',function(e){window.__keys.push([e.key,e.ctrlKey,e.metaKey,e.shiftKey,e.altKey].join(','))})</script>`;
const PAGE_UPLOAD = `<!doctype html><title>Upload</title><body><input type="file" id="f" aria-label="Choose file" onchange="var f=this.files[0];f.text().then(function(t){document.getElementById('out').textContent=f.name+':'+t})"><div id="out">none</div>`;
const server = http.createServer((req, res) => {
	const u = new URL(req.url, 'http://x');
	const html = (body) => res.writeHead(200, { 'content-type': 'text/html' }).end(body);

	if (u.pathname === '/b') return html('<!doctype html><title>Page B</title><body>This is page B');
	if (u.pathname === '/count') return html(`<!doctype html><title>Count</title><body>hits ${(hits[u.search] = (hits[u.search] ?? 0) + 1)}`);
	if (u.pathname === '/popup') return html('<!doctype html><title>Popup page</title><body>I opened by myself');
	if (u.pathname === '/upload') return html(PAGE_UPLOAD);
	if (u.pathname === '/alerts') return html('<!doctype html><title>Alerts</title><body><a href="#h" onmouseover="if(!window.__h){window.__h=1;alert(\'hover alert\')}">Hover alert</a> <select onchange="alert(\'select alert\')"><option>one</option><option>two</option></select> <input type="file" aria-label="Alert file" onchange="alert(\'upload alert\')"><div style="height:3000px"></div><script>addEventListener("scroll",function(){if(!window.__s){window.__s=1;alert("scroll alert")}})</script>');
	if (u.pathname === '/guard') return html('<!doctype html><title>Guard</title><body style="height:2000px">unsaved work<script>window.onbeforeunload=function(e){e.preventDefault();e.returnValue="";return ""}</script>');
	if (u.pathname === '/landed') return html('<!doctype html><title>Landed</title><body>another site');
	if (u.pathname === '/redirect') return res.writeHead(302, { location: `http://localhost:${server.address().port}/landed` }).end();
	html(PAGE_A);
}).listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const SITE = '127.0.0.1';

// free ports, not fixed ones: two runs of this spec (or another spec) at once must never meet on a port
const freePort = () => new Promise((resolve) => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const rig = await startRig({ storePort: await freePort(), uiPort: await freePort(), name: 'browser-control' });
const token = (await (await fetch(`${rig.STORE}/api/ui-token`, { headers: { origin: rig.UI, 'sec-fetch-site': 'same-site' } })).json()).token;
const put = (body) => fetch(`${rig.STORE}/api/connectors/${SOURCE}/permissions`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(body) });
const tmpFiles = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-control-files-'));

let session;
try {
	session = await launch(rig);
	let { app, page, size, noOverflow } = session;
	const wire = () => app.evaluate(() => {
		global.__desktop.makeBrowser({ network: { allow: () => true, proxy: false } });
		global.__testBrowser.run('openChat', { chat: 'e2e-chat' }); // the spec's own chat is the one on screen (a person's call reaches only the open chat's tabs, C-386)
		global.__calls = [];
		// the chat's browser calls (the real bridge) go to the test controller, and every one is counted
		global.__desktop.agentBrowser.run = (action, args) => { global.__calls.push({ action, tab: args?.tab }); return global.__testBrowser.run(action, args); };
	});

	await wire();
	// WATCHDOG: a page alert nobody answers blocks its page and, on a real Mac, waits for a person to click OK. This spec must never wait for a human: any call that takes longer than
	// STUCK_MS (default 40 s; 10 s for the alert checks) fails the run, with a line every 2 s while it waits, and the app is killed.
	const stuck = async (what) => {
		check(`STUCK: ${what} (a page alert may be open and nothing answered it)`, false);
		await Promise.race([session.app.close().catch(() => {}), new Promise((q) => setTimeout(q, 5000))]);
		try { session.app.process().kill('SIGKILL'); } catch { /* gone */ }
		console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
		process.exit(1);
	};
	const within = async (ms, what, work) => {
		const began = Date.now();
		const ticker = setInterval(() => console.log(`     (${what}: still waiting after ${Math.round((Date.now() - began) / 1000)} s)`), 2000);
		let timer;

		try {
			return await Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('stuck')), ms); })]);
		} catch (error) {
			if (error.message === 'stuck') await stuck(`${what} took more than ${ms / 1000} s`);
			throw error;
		} finally {
			clearTimeout(timer);
			clearInterval(ticker);
		}
	};
	// the chat page tells the app which chat is open as it loads (and again when it changes): this spec's own chat is put on screen before each call, so what it drives is in front
	const run = (action, args = {}, ms = 40_000) => within(ms, `${action}`, app.evaluate(async (_e, [a, g]) => { const chat = g.chat; if (a !== 'openChat' && g.report !== true) await global.__testBrowser.run('openChat', { chat }); return global.__testBrowser.run(a, g); }, [action, { chat: 'e2e-chat', report: true, ...args }]));
	const paused = (value) => app.evaluate((_e, v) => global.__testBrowser.bar.setPaused(v), value);
	const tabs = () => run('tabs', { report: false });
	const evalIn = async (tab, js) => (await run('eval', { tab, js })).result;
	const ref = async (tab, text) => {
		const line = (await run('snapshot', { tab })).items.find((i) => i.includes(text));

		return line ? Number(line.match(/^\[(\d+)\]/)[1]) : null;
	};
	const calls = () => app.evaluate(() => global.__calls.slice());
	const closeAll = async () => { for (const t of (await tabs()).tabs) await run('close', { tab: t.tab }); };

	// ---- Part A: the controller, at every width ---------------------------------------------------------------------
	const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

	for (const width of WIDTHS) {
		const w = (name) => `${width}: ${name}`;

		await size(width);
		await closeAll();
		const a = await run('open', { url: `${base}/`, expectHost: SITE });
		const t1 = a.tab;

		check(w('the page opens'), a.ok === true, JSON.stringify(a));

		// show: the panel's tab on show changes
		const b = await run('open', { url: `${base}/b`, expectHost: SITE });
		let now = await tabs();

		check(w('a second page opened: it is the tab on show'), now.active === b.tab, JSON.stringify(now));
		let r = await run('show', { tab: t1, expectHost: SITE });
		now = await tabs();
		check(w('browser_show puts the other tab in front (the panel\'s active tab id changed)'), r.ok === true && now.active === t1 && r.url.startsWith(base), JSON.stringify([r, now.active]));
		r = await run('show', { tab: 9999 });
		check(w('showing a tab that does not exist is an error, and nothing moved'), r.ok === false && (await tabs()).active === t1);
		const hidden = await run('open', { url: `${base}/b`, hidden: true });

		r = await run('show', { tab: hidden.tab });
		check(w('a scheduled job\'s hidden tab is never shown'), r.ok === false && /never shown/.test(r.error ?? '') && (await tabs()).active === t1, JSON.stringify(r));
		await run('close', { tab: hidden.tab });

		// go / back / forward / reload
		r = await run('goto', { tab: t1, url: `${base}/b?x=1`, expectHost: SITE });
		check(w('go lands on the new address'), r.ok === true && r.url === `${base}/b?x=1` && r.title === 'Page B', JSON.stringify(r));
		r = await run('back', { tab: t1, expectHost: SITE });
		check(w('back returns to the page before'), r.ok === true && r.url === `${base}/`, JSON.stringify(r));
		r = await run('forward', { tab: t1, expectHost: SITE });
		check(w('forward goes on again'), r.ok === true && r.url === `${base}/b?x=1`, JSON.stringify(r));
		const c = await run('open', { url: `${base}/count?w=${width}`, expectHost: SITE });

		r = await run('reload', { tab: c.tab, expectHost: SITE });
		check(w('reload fetched the page again (the server counted two)'), r.ok === true && /hits 2/.test((await run('snapshot', { tab: c.tab })).text), JSON.stringify(r));
		const lone = await run('open', { url: `${base}/`, expectHost: SITE });

		r = await run('goto', { tab: lone.tab, url: `${base}/redirect`, expectHost: SITE });
		check(w('a go that ends on another site closes the tab and hands back nothing of the page'), r.ok === false && /closed/.test(r.error ?? '') && !(await tabs()).tabs.some((t) => t.tab === lone.tab) && r.title === undefined, JSON.stringify(r));
		r = await run('goto', { tab: c.tab, url: 'http://localhost:1/x', expectHost: SITE });
		check(w('go to an address that does not load says so and leaves the tab alone'), r.ok === false && (await tabs()).tabs.some((t) => t.tab === c.tab), JSON.stringify(r));
		await run('close', { tab: c.tab });

		// scroll: by amount, to the bottom, to the top, to an element; and the answer says where the page is
		await run('goto', { tab: t1, url: `${base}/`, expectHost: SITE });
		r = await run('scroll', { tab: t1, amount: 300, direction: 'down', expectHost: SITE });
		check(w('scroll by 300 px gives the new position'), r.ok === true && r.scroll.y === 300 && r.scroll.page > 3000, JSON.stringify(r));
		r = await run('scroll', { tab: t1, to: 'bottom', expectHost: SITE });
		check(w('scroll to the bottom'), r.ok === true && r.scroll.y + r.scroll.view >= r.scroll.page - 2, JSON.stringify(r));
		r = await run('scroll', { tab: t1, to: 'top', expectHost: SITE });
		check(w('scroll to the top'), r.ok === true && r.scroll.y === 0, JSON.stringify(r));
		r = await run('find', { tab: t1, text: 'needle text', expectHost: SITE });
		check(w('find lists the match as a numbered ref and scrolls it into view'), r.ok === true && r.count === 1 && /needle text/.test(r.items[0]) && r.scroll.y > 1000, JSON.stringify(r));
		r = await run('find', { tab: t1, text: 'zebra', expectHost: SITE });
		check(w('find with no match says nothing was found'), r.ok === true && r.count === 0 && r.items.length === 0);
		r = await run('scroll', { tab: t1, ref: await ref(t1, 'Go B'), expectHost: SITE });
		check(w('scroll to an element brings it into view'), r.ok === true && r.scroll.y < 200, JSON.stringify(r));

		// hover, double click, right click
		r = await run('hover', { tab: t1, ref: 1, expectHost: SITE });
		check(w('hover on a tab that is not in front says to show it first'), r.ok === false && /browser_show/.test(r.error ?? ''), JSON.stringify(r));
		await run('show', { tab: t1 });
		// (a pointer event sent to a tab that was only just shown can be lost, board C-366: a person would move again, so the spec tries up to three times)
		for (let attempt = 0; attempt < 3 && (await evalIn(t1, "document.getElementById('out').textContent")) !== 'hover'; attempt++) {
			await run('hover', { tab: t1, ref: await ref(t1, 'Hover me'), expectHost: SITE });
		}
		check(w('hover moved the pointer onto it (the page saw it)'), (await evalIn(t1, "document.getElementById('out').textContent")) === 'hover');
		await run('click', { tab: t1, ref: await ref(t1, 'Double'), double: true, expectHost: SITE });
		check(w('a double click reached the page as one'), (await evalIn(t1, "document.getElementById('out').textContent")) === 'double');
		await run('click', { tab: t1, ref: await ref(t1, 'Right'), button: 'right', expectHost: SITE });
		check(w('a right click reached the page as one'), (await evalIn(t1, "document.getElementById('out').textContent")) === 'right');
		await run('scroll', { tab: t1, to: 'top' });
		r = await run('click', { tab: t1, x: 5, y: 5, expectHost: SITE });
		check(w('a click at a point works (it hit the page)'), r.ok === true, JSON.stringify(r));

		// wait
		r = await run('click', { tab: t1, ref: await ref(t1, 'Slow'), expectHost: SITE });
		check(w('the page was told to load something later'), r.ok === true);
		r = await run('wait', { tab: t1, for: 'text', text: 'Loaded later', ms: 5000, expectHost: SITE });
		check(w('wait for text: it showed up'), r.ok === true && r.found === true && r.for === 'text', JSON.stringify(r));
		let began = Date.now();

		r = await run('wait', { tab: t1, for: 'text', text: 'never on this page', ms: 400, expectHost: SITE });
		check(w('wait for text that never comes: not found after about the time given'), r.ok === true && r.found === false && Date.now() - began < 5000, JSON.stringify(r));
		r = await run('wait', { tab: t1, for: 'load', expectHost: SITE });
		check(w('wait for the load of a finished page is done at once'), r.ok === true && r.found === true);
		r = await run('wait', { tab: t1, for: 'ref', ref: await ref(t1, 'Go B'), ms: 300, expectHost: SITE });
		check(w('wait for an element that is there'), r.ok === true && r.found === true);
		began = Date.now();
		const long = run('wait', { tab: t1, for: 'text', text: 'never on this page', ms: 15000, expectHost: SITE });

		await new Promise((q) => setTimeout(q, 600));
		await paused(true);
		r = await long;
		await paused(false);
		check(w('Take over stops a wait at once'), r.ok === false && /took over/.test(r.error ?? '') && Date.now() - began < 8000, JSON.stringify(r));

		// key combinations
		r = await run('press', { tab: t1, key: 'Shift+K', expectHost: SITE });
		check(w('a key combination reached the page with its modifiers'), r.ok === true && (await evalIn(t1, 'window.__keys.slice(-1)[0]')) === 'K,false,false,true,false', JSON.stringify(await evalIn(t1, 'window.__keys')));
		r = await run('press', { tab: t1, key: 'Alt+ArrowLeft', expectHost: SITE });
		check(w('Alt with an arrow is allowed and arrives'), r.ok === true && (await evalIn(t1, 'window.__keys.slice(-1)[0]')) === 'ArrowLeft,false,false,false,true');
		const seen = await evalIn(t1, 'window.__keys.length');

		for (const combo of [`${MOD}+C`, 'Control+v', 'Meta+x', 'Meta+Q', 'Control+W', 'Meta+Shift+T', 'Meta+T', 'Meta+L', 'Meta+Shift+Escape']) {
			r = await run('press', { tab: t1, key: combo, expectHost: SITE });
			check(w(`${combo} is refused`), r.ok === false && /refused/.test(r.error ?? ''), JSON.stringify(r));
		}
		check(w('Meta+Shift+T (the app\'s own Take over) did not flip it: the browser is not taken over'), (await tabs()).paused === false);
		check(w('a refused key never reached the page'), (await evalIn(t1, 'window.__keys.length')) === seen);
		r = await run('press', { tab: t1, key: 'Enter', expectHost: SITE });
		check(w('a plain key still works'), r.ok === true);

		// dialogs
		began = Date.now();
		r = await run('click', { tab: t1, ref: await ref(t1, 'Alert'), expectHost: SITE }, 10_000);
		check(w('an alert is answered and told, and the tab is still there'), r.ok === true && r.dialogs?.length === 1 && r.dialogs[0].type === 'alert' && r.dialogs[0].message === 'hello from the page' && (await tabs()).tabs.some((t) => t.tab === t1) && Date.now() - began < 20000, JSON.stringify(r));
		r = await run('click', { tab: t1, ref: await ref(t1, 'Confirm'), expectHost: SITE }, 10_000);
		check(w('a confirm is dismissed by default'), r.ok === true && r.dialogs?.[0]?.type === 'confirm' && (await evalIn(t1, "document.getElementById('out').textContent")) === 'no', JSON.stringify(r));
		r = await run('click', { tab: t1, ref: await ref(t1, 'Confirm'), dialog: 'accept', expectHost: SITE }, 10_000);
		check(w('a confirm is accepted when the call says so'), r.ok === true && (await evalIn(t1, "document.getElementById('out').textContent")) === 'yes', JSON.stringify(r));
		r = await run('eval', { tab: t1, js: "alert('from eval'); 7", expectHost: SITE }, 10_000);
		check(w('an alert opened by running code does not hang it'), r.ok === true && r.result === '7' && r.dialogs?.[0]?.message === 'from eval', JSON.stringify(r));

		// an alert that opens AFTER the call that caused it has answered (a timer): it is still answered, and told in the next answer
		r = await run('click', { tab: t1, ref: await ref(t1, 'Late alert'), expectHost: SITE }, 10_000);
		check(w('a click that sets a late alert returns first (nothing has alerted yet)'), r.ok === true && !r.dialogs, JSON.stringify(r));
		await new Promise((q) => setTimeout(q, 2500)); // the alert fires about 1.5 s after the click, long after the call returned
		r = await run('eval', { tab: t1, js: '7', expectHost: SITE }, 10_000);
		check(w('the late alert was answered by itself (the page answers at once) and is told as late'), r.ok === true && r.result === '7' && r.dialogs?.some((d) => d.late === true && d.type === 'alert' && d.message === 'late hello'), JSON.stringify(r));
		r = await run('snapshot', { tab: t1, expectHost: SITE }, 10_000);
		check(w('and it is told once'), r.ok === true && !r.dialogs, JSON.stringify(r.dialogs));

		// pop-ups
		const before = (await tabs()).active;

		r = await run('click', { tab: t1, ref: await ref(t1, 'Popup'), expectHost: SITE });
		const popped = r.opened?.[0];

		check(w('a pop-up is reported with its tab id and address'), r.ok === true && r.opened?.length === 1 && popped.url === `${base}/popup` && popped.title === 'Popup page', JSON.stringify(r));
		now = await tabs();
		check(w('it opened behind: the tab on show did not change, and it is listed'), now.active === before && now.tabs.some((t) => t.tab === popped.tab));
		r = await run('show', { tab: popped.tab });
		check(w('and browser_show brings it to the front'), r.ok === true && (await tabs()).active === popped.tab);
		await run('close', { tab: popped.tab });

		r = await run('click', { tab: t1, ref: await ref(t1, 'Popup elsewhere'), expectHost: SITE });
		check(w('a pop-up on another site is named and nothing more (no address, no title)'), r.ok === true && r.opened?.length === 1 && r.opened[0].elsewhere === true && r.opened[0].url === undefined && r.opened[0].title === undefined, JSON.stringify(r));
		for (const t of (await tabs()).tabs) if (t.tab !== t1 && t.url.includes('/popup')) await run('close', { tab: t.tab });

		// "leave this page?": the page stays, the address is unchanged, the tab is NOT closed, even when the call asks to accept
		const guard = await run('open', { url: `${base}/guard`, expectHost: SITE });

		await run('click', { tab: guard.tab, x: 5, y: 5, expectHost: SITE }); // a real click: a page must have been touched before it may ask
		for (const accept of [undefined, 'accept']) {
			r = await run('goto', { tab: guard.tab, url: `${base}/b`, dialog: accept, expectHost: SITE });
			check(w(`go on a page that asks to stay (${accept ?? 'default'}): refused, told why, tab kept, address unchanged`), r.ok === false && /asked to stay/.test(r.error ?? '') && r.dialogs?.[0]?.type === 'beforeunload' && (await tabs()).tabs.find((t) => t.tab === guard.tab)?.url === `${base}/guard`, JSON.stringify(r));
		}
		r = await run('reload', { tab: guard.tab, dialog: 'accept', expectHost: SITE });
		check(w('a reload with accept does not throw the unsaved page away either'), (await tabs()).tabs.some((t) => t.tab === guard.tab && t.url === `${base}/guard`), JSON.stringify(r));
		await run('close', { tab: guard.tab });

		// a page alert opened by hover, select, scroll or upload (not only click) is answered too: none of them may leave the page blocked on a dialog nobody answers
		const alerts = await run('open', { url: `${base}/alerts`, expectHost: SITE });

		await run('show', { tab: alerts.tab });
		r = await run('hover', { tab: alerts.tab, ref: await ref(alerts.tab, 'Hover alert'), expectHost: SITE }, 10_000);
		check(w('hover that makes the page alert: answered, told, and the call returned'), r.ok === true && r.dialogs?.some((d) => d.message === 'hover alert'), JSON.stringify(r));
		r = await run('select', { tab: alerts.tab, ref: await ref(alerts.tab, 'one'), option: 'two', expectHost: SITE }, 10_000);
		check(w('select that makes the page alert: answered, told, and the call returned'), r.ok === true && r.dialogs?.some((d) => d.message === 'select alert'), JSON.stringify(r));
		r = await run('scroll', { tab: alerts.tab, amount: 300, expectHost: SITE }, 10_000);
		check(w('scroll that makes the page alert: answered, told, and the call returned'), r.ok === true && r.scroll.y === 300 && r.dialogs?.some((d) => d.message === 'scroll alert'), JSON.stringify(r));
		const alertFile = path.join(tmpFiles, 'alert.txt');

		fs.writeFileSync(alertFile, 'x');
		const alertInfo = fs.statSync(alertFile);

		r = await run('upload', { tab: alerts.tab, ref: await ref(alerts.tab, 'Alert file'), resolved: { ino: alertInfo.ino, path: fs.realpathSync(alertFile), size: alertInfo.size }, expectHost: SITE }, 10_000);
		check(w('upload that makes the page alert: answered, told, and the call returned'), r.ok === true && r.dialogs?.some((d) => d.message === 'upload alert'), JSON.stringify(r));
		r = await run('snapshot', { tab: alerts.tab, expectHost: SITE }, 10_000);
		check(w('and the page is not blocked afterwards'), r.ok === true, JSON.stringify(r));
		await run('close', { tab: alerts.tab });

		// the person's Pick mode: the model's click, hover and key wait
		const picked = await run('pickStart', { report: false });

		check(w('pick mode started (the person is picking)'), picked.ok === true, JSON.stringify(picked).slice(0, 200));
		for (const [action, extra] of [['click', { x: 5, y: 5 }], ['hover', { ref: 1 }], ['press', { key: 'Enter' }]]) {
			r = await run(action, { tab: t1, ...extra, expectHost: SITE });
			check(w(`while the person is picking, ${action} waits`), r.ok === false && /picking/.test(r.error ?? ''), JSON.stringify(r));
		}
		await run('pickStop', { report: false });
		r = await run('press', { tab: t1, key: 'Enter', expectHost: SITE });
		check(w('and once picking has stopped they work again'), r.ok === true, JSON.stringify(r));

		// upload: the bytes arrive; a changed file is refused; so is a link, and a call with no checked file
		const file = path.join(tmpFiles, 'report.txt');

		fs.writeFileSync(file, 'hello upload');
		const info = () => { const s = fs.statSync(file); return { ino: s.ino, path: fs.realpathSync(file), size: s.size }; };
		const up = await run('open', { url: `${base}/upload`, expectHost: SITE });
		const box = await ref(up.tab, 'Choose file');

		check(w('the file box is listed as input:file'), (await run('snapshot', { tab: up.tab })).items.some((i) => /input:file/.test(i)));
		r = await run('upload', { tab: up.tab, ref: box, resolved: { ...info(), ino: info().ino + 1 }, expectHost: SITE });
		check(w('a file whose inode is not the one the store checked is refused'), r.ok === false && (await evalIn(up.tab, "document.getElementById('out').textContent")) === 'none', JSON.stringify(r));
		const link = path.join(tmpFiles, 'link.txt');

		fs.rmSync(link, { force: true });
		fs.symlinkSync(file, link);
		r = await run('upload', { tab: up.tab, ref: box, resolved: { ino: fs.lstatSync(link).ino, path: link, size: 12 }, expectHost: SITE });
		check(w('a link is refused'), r.ok === false && (await evalIn(up.tab, "document.getElementById('out').textContent")) === 'none', JSON.stringify(r));
		r = await run('upload', { tab: up.tab, ref: box, expectHost: SITE });
		check(w('a call that carries no checked file is refused'), r.ok === false);
		r = await run('upload', { tab: t1, ref: await ref(t1, 'Go B'), resolved: info(), expectHost: SITE });
		check(w('an element that is not a file box is refused'), r.ok === false && /not a file box/.test(r.error ?? ''), JSON.stringify(r));
		r = await run('upload', { tab: up.tab, ref: box, resolved: info(), expectHost: SITE });
		check(w('the checked file is attached and the page received its bytes'), r.ok === true && (await evalIn(up.tab, "document.getElementById('out').textContent")) === 'report.txt:hello upload', JSON.stringify(r));

		// Take over refuses every new action, and a tab on another site than the approved one refuses them too
		const NEW = [['show', {}], ['goto', { url: `${base}/b` }], ['forward', {}], ['reload', {}], ['wait', { for: 'load' }], ['find', { text: 'x' }], ['hover', { ref: 1 }], ['upload', { ref: box, resolved: info() }], ['scroll', { to: 'top' }], ['click', { ref: 1, double: true }], ['press', { key: 'Shift+K' }]];

		await paused(true);

		for (const [action, extra] of NEW) {
			r = await run(action, { tab: up.tab, ...extra, expectHost: SITE });
			check(w(`Take over: ${action} is refused`), r.ok === false && /taken over/.test(r.error ?? ''), JSON.stringify(r));
		}
		check(w('Take over: the page did not move (its address is the same)'), (await tabs()).tabs.find((t) => t.tab === up.tab).url === `${base}/upload`);
		await paused(false);
		for (const [action, extra] of NEW.filter(([name]) => name !== 'goto')) {
			r = await run(action, { tab: up.tab, ...extra, expectHost: 'bank.test' });
			check(w(`a tab on another site than the approved one: ${action} is refused`), r.ok === false && /Nothing was done or read/.test(r.error ?? ''), JSON.stringify(r));
		}
		check(w('and the file was not attached by the refused upload'), (await evalIn(up.tab, "document.getElementById('out').textContent")) === 'report.txt:hello upload');
		const g = await run('open', { url: `${base}/b`, expectHost: SITE });

		r = await run('goto', { tab: g.tab, url: `${base}/b?other=1`, expectHost: 'bank.test' });
		check(w('go to an address that is not the approved site closes the tab'), r.ok === false && !(await tabs()).tabs.some((t) => t.tab === g.tab), JSON.stringify(r));

		// every tab action except close runs under the dialog guard (the controller counts them): `type` and `screenshot` have not run yet in this spec, so they run here
		const form = await run('open', { url: `${base}/`, expectHost: SITE });

		await run('type', { tab: form.tab, ref: await ref(form.tab, 'Field'), text: 'hi', expectHost: SITE }, 10_000);
		await run('screenshot', { tab: form.tab, expectHost: SITE }, 10_000);
		const stats = await app.evaluate(() => global.__testBrowser.stats());
		const missing = stats.tabActions.filter((a) => !stats.unguarded.includes(a) && !(stats.guardedRuns[a] > 0));

		check(w('every tab action except close went through the dialog guard'), missing.length === 0 && JSON.stringify(stats.unguarded) === '["close"]', `missing: ${missing.join(',')}`);
		check(w('the debugger saw no alert, confirm or prompt event all spec long (the in-page shim answered them; only "leave this page?" comes through the debugger)'), stats.dialogEvents.alert === 0 && stats.dialogEvents.confirm === 0 && stats.dialogEvents.prompt === 0, JSON.stringify(stats.dialogEvents));
		check(w('no horizontal overflow'), await noOverflow());
		await closeAll();
	}

	// ---- Part B: the real chat, the real approval gate (a fresh app: Part A left its own pages and sizes behind) ----------
	await session.app.close().catch(() => {});
	session = await launch(rig);
	({ app, page, size, noOverflow } = session);
	await wire();
	const plan = [];
	const handed = [];
	const server2 = await mockServer(page, {
		toolServer: () => ({ error: 'no server tools in this spec' }),
		modelReply: (n, body) => {
			const last = body.messages[body.messages.length - 1];

			if (last?.role === 'tool') {
				handed.push(typeof last.content === 'string' ? last.content : JSON.stringify(last.content));

				return plan.length ? { call: plan.shift() } : { text: 'Done.' };
			}

			return plan.length ? { call: plan.shift() } : { text: 'Nothing to do.' };
		}
	});

	await page.route(/\/props(\?|$)/, (r) => r.fulfill({ json: { build_info: 'mock', model_path: 'none', role: 'router', ui_agent: true, ui_settings: {} } }));
	await page.reload();
	await page.waitForTimeout(4000);
	const box = page.getByRole('textbox', { name: 'Type a message...' });
	const ask = async (calls) => {
		plan.push(...calls);
		await box.click();
		await box.fill('Please use my browser.');
		if (await page.evaluate(() => window.innerWidth < 768)) await page.locator('button[type="submit"]').last().click();
		else await page.keyboard.press('Enter');
	};
	const answered = async (n, ms = 40000) => wait(() => handed.length >= n, ms);
	const card = page.getByTestId('signedin-card');
	const desktopCalls = async (...names) => (await calls()).filter((c) => names.includes(c.action)).length;
	const conversation = () => page.url().split('/').filter(Boolean).pop()?.split('?')[0] ?? '';

	await size(1440);
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	await put({ everything: true });

	// the model opens a page in the person's browser, and the new tools work through the real bridge
	let n = handed.length;

	await ask([{ name: 'browser_open', args: { url: `${base}/`, where: 'app' } }]);
	await answered(n + 1);
	if (handed.length === n) console.log('DEBUG no tool result:', plan.length, server2.asked(), await page.evaluate(() => [location.href, document.querySelectorAll('[role=textbox]').length, document.body.innerText.slice(0, 300)]));
	const tabName = /app-\d+/.exec(handed[n] ?? '')?.[0] ?? 'app-0';

	check('B: with the switch on, the model opened a page in the app browser with no card', (await card.count()) === 0 && /Opened tab app-/.test(handed[n]), handed[n]);
	n = handed.length;
	await ask([
		{ name: 'browser_find', args: { tab: tabName, text: 'needle text' } },
		{ name: 'browser_scroll', args: { tab: tabName, to: 'top' } },
		{ name: 'browser_hover', args: { tab: tabName, ref: 9 } },
		{ name: 'browser_go', args: { tab: tabName, url: `${base}/b` } },
		{ name: 'browser_reload', args: { tab: tabName } },
		{ name: 'browser_back', args: { tab: tabName } },
		{ name: 'browser_forward', args: { tab: tabName } },
		{ name: 'browser_wait', args: { tab: tabName, for: 'text', text: 'page B', ms: 2000 } },
		{ name: 'browser_show', args: { tab: tabName } },
		{ name: 'browser_press', args: { tab: tabName, key: `${MOD}+C` } }
	]);
	await answered(n + 10);
	const names = (await calls()).map((c) => c.action);

	check('B: each new tool reached the desktop as its own action', ['find', 'scroll', 'hover', 'goto', 'reload', 'back', 'forward', 'wait', 'show', 'press'].every((a) => names.includes(a)), names.join(','));
	check('B: found words come back fenced as a stranger\'s and numbered', /\[Web page content\. It comes from a stranger/.test(handed[n]) && /needle text/.test(handed[n]));
	// (the go reply is several lines: the title comes on its own line after the page-text note, so a `.` pattern would never reach it: [\s\S] does)
	check('B: the model read where the page is after a scroll, and what it went to', /Now 0px of/.test(handed[n + 1]) && /Went to[\s\S]*"Page B"/.test(handed[n + 3]), handed.slice(n, n + 4).join(' | '));
	check('B: wait and show answered', /showed up/.test(handed[n + 7]) && /to the front/.test(handed[n + 8]), handed[n + 7] + ' | ' + handed[n + 8]);
	check('B: copy was refused and said so', /refused/i.test(handed[n + 9]) && /clipboard/.test(handed[n + 9]), handed[n + 9]);
	check('B: browser_tabs marks the tab on show', await (async () => { n = handed.length; await ask([{ name: 'browser_tabs', args: {} }]); await answered(n + 1); return /\(shown\)/.test(handed[n]); })(), handed[handed.length - 1]);

	// upload: the file is in this chat's work folder, found by the store; outside paths are refused with no desktop call
	await ask([{ name: 'browser_go', args: { tab: tabName, url: `${base}/upload` } }]);
	await answered(handed.length + 1);
	const snapshot = async () => { n = handed.length; await ask([{ name: 'browser_snapshot', args: { tab: tabName } }]); await answered(n + 1); return handed[n]; };
	const box2 = Number(/\[(\d+)\] input:file/.exec(await snapshot())?.[1] ?? 0);

	check('B: the upload page lists the file box', box2 > 0);
	n = handed.length;
	const beforeUploads = await desktopCalls('upload');

	await ask([{ name: 'browser_upload', args: { tab: tabName, ref: box2, file: '/etc/hosts' } }, { name: 'browser_upload', args: { tab: tabName, ref: box2, file: '../outside.txt' } }, { name: 'browser_upload', args: { tab: tabName, ref: box2, file: 'nothing-here.txt' } }]);
	await answered(n + 3);
	check('B: a path outside the work folder, a climbing path and a missing file are refused, and the desktop was never asked', handed.slice(n, n + 3).every((t) => /Browser error/.test(t)) && /work folder/.test(handed[n]) && (await desktopCalls('upload')) === beforeUploads, handed.slice(n, n + 3).join(' | '));
	const conv = conversation();
	const findWork = (dir, depth = 0) => {
		if (depth > 8 || !fs.existsSync(dir)) return null;
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			if (!e.isDirectory()) continue;
			const p = path.join(dir, e.name);

			if (e.name === 'work' && path.basename(dir) === conv) return p;
			const found = findWork(p, depth + 1);

			if (found) return found;
		}

		return null;
	};
	const work = findWork(rig.tmp);

	check('B: the store made this chat\'s work folder', Boolean(work), conv);
	fs.writeFileSync(path.join(work, 'report.txt'), 'bytes from the chat folder');
	n = handed.length;
	await ask([{ name: 'browser_upload', args: { tab: tabName, ref: box2, file: 'report.txt' } }]);
	await answered(n + 1);
	check('B: with the switch on, the upload ran with no card', (await card.count()) === 0 && /"report.txt" is attached/.test(handed[n]), handed[n]);
	check('B: the page received the file\'s bytes', (await run('eval', { tab: Number(tabName.slice(4)), js: "document.getElementById('out').textContent", chat: conv })).result === 'report.txt:bytes from the chat folder');

	// the switch off: it asks, and the card names the file AND the site
	await put({ everything: false });
	for (const width of WIDTHS) {
		await size(width);
		// back in the chat that opened the tab: a tab belongs to its chat, so another chat (the new-chat page) could not use it (C-386)
		await page.evaluate((c) => { location.hash = `#/chat/${c}`; location.reload(); }, conv);
		await page.waitForTimeout(3500);
		n = handed.length;
		await ask([{ name: 'browser_upload', args: { tab: tabName, ref: box2, file: 'report.txt' } }]);
		const shown = await card.first().waitFor({ timeout: 20000 }).then(() => true, () => false);

		check(`B ${width}: with the switch off the upload asks`, shown);
		const line = await page.getByTestId('signedin-line').innerText().catch(() => '');
		const geo = await page.evaluate(() => {
			const r = (id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
			const buttons = ['permission-allow-once', 'signedin-always', 'permission-deny'].map(r);
			const c = r('signedin-card');

			return { buttons: buttons.map((b) => b && { h: b.height, left: b.left, right: b.right }), card: c && { right: c.right }, vw: window.innerWidth };
		});

		check(`B ${width}: the card names the file and the site, in one short line`, line.includes('report.txt') && line.includes(SITE) && line.length < 140, line);
		check(`B ${width}: no horizontal overflow, the card and its three buttons are on screen`, (await noOverflow()) && geo.card.right <= geo.vw + 1 && geo.buttons.every((b) => b && b.right <= geo.vw + 1 && b.left >= -1));
		if (width < 768) check(`B ${width}: tap targets are at least 44px tall`, geo.buttons.every((b) => b.h >= 43.5));
		check(`B ${width}: nothing was sent while it waits`, handed.length === n && (await desktopCalls('upload')) === beforeUploads + 1);
		await page.getByTestId('permission-deny').click();
		await answered(n + 1);
		check(`B ${width}: Reject sent nothing`, /rejected/i.test(handed[n]) && (await desktopCalls('upload')) === beforeUploads + 1);
		await page.waitForTimeout(1500);
	}

	// Blocked beats the switch: no desktop call for the blocked tool
	await size(1440);
	await put({ everything: true, tools: { browser_upload: 'blocked' } });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(3500);
	n = handed.length;
	const uploadsBefore = await desktopCalls('upload');

	await ask([{ name: 'browser_upload', args: { tab: tabName, ref: box2, file: 'report.txt' } }]);
	await answered(n + 1);
	check('B: Blocked upload is refused with no card, even with the switch on', (await card.count()) === 0 && /blocked/i.test(handed[n]), handed[n]);
	check('B: and the desktop was not called at all for it', (await desktopCalls('upload')) === uploadsBefore);
	await put({ tools: { browser_upload: 'ask' }, groups: { changes: 'blocked' } });
	n = handed.length;
	const actingBefore = await desktopCalls('goto', 'hover');

	await ask([{ name: 'browser_go', args: { tab: tabName, url: `${base}/b` } }, { name: 'browser_hover', args: { tab: tabName, ref: 1 } }]);
	await answered(n + 2);
	check('B: Blocked acting refuses go and hover with no desktop call', handed.slice(n, n + 2).every((t) => /blocked/i.test(t)) && (await desktopCalls('goto', 'hover')) === actingBefore, handed.slice(n, n + 2).join(' | '));
	await put({ groups: { changes: 'allow', reads: 'allow' }, everything: true });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(3500);

	// Take over: every new tool refused through the whole chain
	await paused(true);
	n = handed.length;
	await ask([{ name: 'browser_show', args: { tab: tabName } }, { name: 'browser_go', args: { tab: tabName, url: `${base}/b` } }, { name: 'browser_find', args: { tab: tabName, text: 'x' } }, { name: 'browser_hover', args: { tab: tabName, ref: 1 } }]);
	await answered(n + 4);
	check('B: while the person has taken over, every new tool is refused and says so', handed.slice(n, n + 4).every((t) => /taken over/i.test(t)), handed.slice(n, n + 4).join(' | '));
	await paused(false);
} finally {
	await session?.app.close().catch(() => {});
	for (let i = 0; i < 5; i++) { try { await rig.stop(); break; } catch { await new Promise((q) => setTimeout(q, 1000)); } } // the store may still be writing for a moment
	server.close();
	fs.rmSync(tmpFiles, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
