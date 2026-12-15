// Per-chat side panel, slice 2 (docs/plans/per-chat-panel.md): each chat OWNS its browser tabs. REAL Electron app, a throwaway store and data folder (helpers/stack.mjs),
// and a local fake server for every page (the controller's `network` option); no real site. Asserts STATE: the `tabs` answers, which views are children of the chat window,
// the saved file, the download folders. At 1440, 1024 and 768 the page is docked over the panel; at 390 (a phone has no side panel) nothing is docked: no native view on the window.
//   - a chat's tab set is its own: two tabs in A, a new chat is clean, a tab opened there stays there, back in A both come back and the tab in front is the same;
//   - agent scope: B's agent cannot list, act on, show or close A's tab (the answer for an id that was never made), A's agent can act on its own tab while A is not on screen,
//     a tab opened for a chat that is not on screen is parked and never shown by another chat, and a call that says it is the agent's without a chat is refused;
//   - a person's download in A's tab lands in A while B is on screen;
//   - the 16-page limit: the least recently shown pages close, their address stays, and they load again on demand; one whose address is blocked now says so;
//   - the saved file: addresses only (no query or fragment), no job tab, no new-chat tab, mode 0600; after a restart the tabs come back and only the one in front loads.
import { electron } from './helpers/launch.mjs';
import { downloadIn, inApp, setViewport } from './helpers/window.mjs';
import { DATA, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(100); } return false; };

const hits = {}; // path -> how many times the server was asked (a page that must NOT be opened again is seen here)
let slowPath = ''; // a path the server answers late (a page coming back from its address takes a while)
const server = http.createServer((req, res) => {
	const u = new URL(req.url, 'http://x');

	hits[u.pathname] = (hits[u.pathname] ?? 0) + 1;
	if (u.pathname === slowPath) return void setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>page ${u.pathname}</title><body>slow</body>`), 900);
	if (u.pathname === '/opener') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>opener</title><body><button onclick="window.open(\'/popup-target\')">pop</button></body>');

	if (u.pathname === '/file.csv') return res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="owned.csv"' }).end('a,b\n1,2\n');
	res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>page ${u.pathname}</title><body><h1>page ${u.pathname}</h1><button>press</button></body>`);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const launch = () => electron.launch({ args: [dir, `--user-data-dir=${profile}`], env: { ...process.env, LLAMA_BROWSER_DOWNLOAD_WAIT_MS: '15000' } });
const tabsFile = path.join(DATA, 'browser-tabs.json');
const chatDl = (chat) => path.join(DATA, 'chats', chat, 'work', 'downloads');
const ls = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((n) => !n.startsWith('.')).sort() : []);

let app = await launch();
const brain = (a) => ({ run: (action, args = {}) => a.evaluate((_e, [x, y]) => global.__testBrowser.run(x, y), [action, args]) });
let { run } = brain(app);
const asA = (chat) => ({ chat, report: true });
const list = async (args = {}) => (await run('tabs', args)).tabs;
const views = (a) => inApp(a, 'return main.contentView.children.map((v) => v.getBounds());');
const viewsShown = (a) => inApp(a, 'return main.contentView.children.map((v) => ({ visible: v.getVisible(), w: v.getBounds().width }));');
const within = (ms, p) => Promise.race([p, new Promise((r) => setTimeout(() => r({ ok: false, error: `no answer in ${ms} ms` }), ms))]);
const settings = async () => { await sleep(1300); return fs.existsSync(tabsFile) ? JSON.parse(fs.readFileSync(tabsFile, 'utf8')) : null; };

try {
	let page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(2500);
	await app.evaluate(({}, [urlBase, deny]) => { global.__blocked = deny; global.__desktop.makeBrowser({ network: { allow: (u) => { try { const p = new URL(u); const ok = p.href.startsWith(urlBase) && !global.__blocked.includes(p.pathname); return p.pathname === '/popup-target' ? new Promise((r) => setTimeout(() => r(ok), 500)) : ok; } catch { return false; } }, proxy: false }, onLog: () => {} }); }, [base, []]);
	const block = (paths) => app.evaluate(({}, p) => { global.__blocked = p; }, paths);
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const dock = async (chat) => {
		const [w, h] = await inApp(app, 'return main.getContentSize();');

		return run('dock', { chat, x: Math.round(w * 0.4), y: 60, width: Math.round(w * 0.55), height: h - 100, vw: w, vh: h });
	};

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		const L = `${width}`;
		const phone = width < 768; // a phone has no side panel: nothing is docked
		const a = `a${width}`, b = `b${width}`;

		await setViewport(app, page, width, height, 500);
		await run('undock'); // the page's panel is gone or sized anew for this width: its area is said again below (a phone has none)
		await run('openChat', { chat: a });
		if (!phone) check(`${L}: the panel's area is taken`, (await dock(a)).ok === true);
		const one = await run('open', { url: `${base}/${L}/one` });
		const two = await run('open', { url: `${base}/${L}/two` });

		check(`${L}: A has its two tabs, the last in front`, (await list()).length === 2 && (await run('tabs')).active === two.tab, JSON.stringify(await list()));
		check(`${L}: ${phone ? 'nothing is docked on the phone' : 'exactly the tab in front is on the chat window'}`, (await views(app)).length === (phone ? 0 : 1), JSON.stringify(await views(app)));
		check(`${L}: no horizontal overflow`, (await overflow()) <= 0);

		await run('openChat', { chat: null });
		check(`${L}: a new chat is clean: no tabs, nothing in front, no view on the window`, (await list()).length === 0 && (await run('tabs')).active === null && (await views(app)).length === 0);
		const draft = await run('open', { url: `${base}/${L}/draft` });

		check(`${L}: a tab opened on the new-chat page stays there`, (await list()).length === 1 && draft.ok === true);
		await run('openChat', { chat: a });
		if (!phone) await dock(a);
		check(`${L}: back in A both tabs are back, the draft's is not A's, and the one in front is the same`, (await list()).map((t) => t.tab).join() === [one.tab, two.tab].join() && (await run('tabs')).active === two.tab);
		check(`${L}: ${phone ? 'still nothing docked' : 'only A\'s front tab is on the window'}`, (await views(app)).length === (phone ? 0 : 1));

		if (!phone) {
			// switching chats: the incoming page is NOT shown at the old chat's panel position, a late undock or dock from the chat just left changes nothing
			await run('openChat', { chat: null });
			const fresh = await viewsShown(app);

			check(`${L}: right after a switch the incoming page is hidden until its own panel says where it is`, fresh.length === 1 && fresh[0].visible === false, JSON.stringify(fresh));
			await dock(null);
			const placed = await viewsShown(app);

			check(`${L}: and shown once the panel of the open chat has said where it is`, placed.length === 1 && placed[0].visible === true && placed[0].w > 100, JSON.stringify(placed));
			const [cw, ch] = await inApp(app, 'return main.getContentSize();');

			check(`${L}: a late undock and a late dock from the chat just left are ignored`, (await run('undock', { chat: a })).ignored === true && (await run('dock', { chat: a, x: 5, y: 5, width: 100, height: 100, vw: cw, vh: ch })).ok === false && JSON.stringify(await viewsShown(app)) === JSON.stringify(placed));
			await run('openChat', { chat: a });
			await dock(a);
			check(`${L}: back in A its page is hidden then shown the same way`, (await viewsShown(app)).length === 1);
		}
		// B is on screen: A's agent works in the background, B's agent cannot reach A
		await run('openChat', { chat: b });
		const bOne = await run('open', { url: `${base}/${L}/b-one` });
		if (!phone) await dock(b);
		const mine = await run('open', { url: `${base}/${L}/a-only`, ...asA(a) });

		check(`${L}: A's agent opened a tab for A while B is on screen`, mine.ok === true, JSON.stringify(mine));
		check(`${L}: B's own tab list does not show it`, (await list()).map((t) => t.tab).join() === String(bOne.tab));
		const aList = (await run('tabs', asA(a))).tabs;

		check(`${L}: A's agent lists A's three tabs, the new one parked`, aList.length === 3 && aList.find((t) => t.tab === mine.tab)?.parked === true, JSON.stringify(aList));
		check(`${L}: B's agent lists B's tab only`, (await run('tabs', asA(b))).tabs.map((t) => t.tab).join() === String(bOne.tab));
		const notOpen = (r) => r.ok === false && /is not open/.test(r.error);

		check(`${L}: B's agent cannot snapshot, click, show or close A's tab (the answer for a tab that was never made)`, notOpen(await run('snapshot', { tab: mine.tab, ...asA(b) })) && notOpen(await run('click', { tab: mine.tab, ref: 1, ...asA(b) })) && notOpen(await run('show', { tab: mine.tab, ...asA(b) })) && notOpen(await run('close', { tab: mine.tab, ...asA(b) })) && notOpen(await run('eval', { tab: mine.tab, js: 'document.title', ...asA(b) })), '');
		check(`${L}: the same words for a tab that never existed (nothing leaks)`, (await run('snapshot', { tab: 9999, ...asA(b) })).error.replace('9999', 'N') === (await run('snapshot', { tab: mine.tab, ...asA(b) })).error.replace(String(mine.tab), 'N'));
		check(`${L}: the person's show-tab of A's tab, from B, is refused`, (await run('show-tab', { tab: mine.tab })).ok === false);
		await app.evaluate(({}, id) => global.__testBrowser.bar.closeTab(id), mine.tab);
		check(`${L}: the toolbar cannot close a tab of a chat that is not open`, (await run('tabs', asA(a))).tabs.some((t) => t.tab === mine.tab));
		check(`${L}: a call that says it is the agent's without a chat is refused`, (await run('tabs', { report: true })).ok === false);
		const snap = await run('snapshot', { tab: mine.tab, ...asA(a) });

		check(`${L}: A's agent can act on its own parked tab (it is on the stage, not on no window)`, snap.ok === true && JSON.stringify(snap).includes('a-only'), JSON.stringify(snap).slice(0, 200));
		const late = await run('eval', { tab: mine.tab, js: "setTimeout(() => alert('late'), 300); 1", ...asA(a) });

		await sleep(900);
		const afterAlert = await within(20000, run('eval', { tab: mine.tab, js: '1 + 1', ...asA(a) }));

		check(`${L}: an alert on a parked page does not leave its next call hanging`, late.ok === true && afterAlert.ok === true && afterAlert.result === '2', JSON.stringify(afterAlert));
		check(`${L}: A's tab is not on the chat window while B is`, (await views(app)).length === (phone ? 0 : 1));
		const shown = await run('show', { tab: mine.tab, ...asA(a) });

		check(`${L}: A's agent showing its tab only makes it the one A shows: B's window is unchanged`, shown.ok === true && (await run('tabs')).active === bOne.tab && (await views(app)).length === (phone ? 0 : 1));

		// the download is the owner's (A), not the chat on screen (B)
		await downloadIn(app, `${base}/${L}/a-only`, `${base}/file.csv`);
		const appDir = path.join(DATA, 'browser-downloads');
		const appFiles = () => (fs.existsSync(appDir) ? fs.readdirSync(appDir).length : 0);
		const appWas = appFiles();

		check(`${L}: a download from A's parked tab (B is on screen) goes to the app folder: not to A, not to B`, (await until(() => appFiles() > appWas)) && !ls(chatDl(a)).includes('owned.csv') && !ls(chatDl(b)).includes('owned.csv'), `${ls(chatDl(a))} | ${ls(chatDl(b))}`);
		const sent = [await run('openChat', { chat: 'x', report: true }), await run('adoptDraft', { chat: 'x', report: true }), await run('forgetChat', { chat: a, report: true })];

		check(`${L}: an agent call cannot switch chats, move tabs or delete a chat's tabs`, sent.every((r) => r.ok === false && /not available/.test(r.error)) && (await run('tabs', asA(a))).tabs.length === 3);

		await run('openChat', { chat: a });
		if (!phone) await dock(a);
		check(`${L}: coming back to A shows the tab its agent put in front`, (await run('tabs')).active === mine.tab);
		// A is on screen and its tab is in front: now a download from it is A's
		await downloadIn(app, `${base}/${L}/a-only`, `${base}/file.csv`);
		check(`${L}: a download from the front tab of the open chat A lands in A`, await until(() => ls(chatDl(a)).includes('owned.csv')) && !ls(chatDl(b)).includes('owned.csv'), `${ls(chatDl(a))} | ${ls(chatDl(b))}`);
		const listed = await run('tabs', asA(a));
		const next = await run('snapshot', { tab: mine.tab, ...asA(a) });

		check(`${L}: listing tabs does not use up the download note: the next real action of the chat tells it`, listed.downloads === undefined && next.downloads?.length === 1 && next.downloads[0].ok === true, JSON.stringify({ listed: listed.downloads, next: next.downloads }));
		for (const chat of [a, b]) await run('forgetChat', { chat });
		await run('forgetChat', { chat: ':nope' });
		check(`${L}: deleting the chats closes their tabs; the new-chat page's tab stays`, (await list()).length === 0);
		await run('openChat', { chat: null });
		await run('close', { tab: draft.tab });
	}

	// ---- the 16-page limit (state only: no layout in it) ----
	await run('openChat', { chat: null });
	const chats = ['c1', 'c2', 'c3'];
	const made = {};

	for (const c of chats) {
		await run('openChat', { chat: c });
		made[c] = [];
		for (let n = 1; n <= 6; n++) made[c].push((await run('open', { url: `${base}/cap/${c}/${n}` })).tab);
	}
	const all = async () => (await Promise.all(chats.map(async (c) => (await run('tabs', asA(c))).tabs.map((t) => ({ ...t, chat: c }))))).flat();
	let every = await all();

	check('18 tabs are listed, but no more than 16 pages are alive', every.length === 18 && every.filter((t) => t.loaded).length === 16, `${every.length} ${every.filter((t) => t.loaded).length}`);
	const closed = every.filter((t) => !t.loaded);

	check('the closed ones are the least recently shown, and the address of each is kept', closed.length === 2 && closed.every((t) => t.url.startsWith(`${base}/cap/`)) && closed.every((t) => t.chat === 'c1'), JSON.stringify(closed));
	check('the page in front of the chat on screen is alive', every.find((t) => t.tab === (made.c3.at(-1))).loaded === true);
	const target = closed[0];
	const reloaded = await run('snapshot', { tab: target.tab, ...asA('c1') });

	every = await all();
	check('the agent is told the page was loaded again from its address', typeof reloaded.reloaded === 'string' && /loaded again/.test(reloaded.reloaded));
	check('an agent acting on a closed tab loads it again (its own address, never another page)', reloaded.ok === true && every.find((t) => t.tab === target.tab).loaded === true && every.find((t) => t.tab === target.tab).url === target.url && every.filter((t) => t.loaded).length === 16, JSON.stringify(reloaded).slice(0, 200));
	const second = every.filter((t) => !t.loaded).find((t) => t.chat === 'c1' || t.chat === 'c2');

	await block([new URL(second.url).pathname]);
	const refused = await run('snapshot', { tab: second.tab, ...asA(second.chat) });

	check('a closed tab whose address is not allowed now says so, and loads nothing', refused.ok === false && /can no longer be opened/.test(refused.error) && (await all()).find((t) => t.tab === second.tab).loaded === false, JSON.stringify(refused));
	await block([]);

	// a page coming back from its address is not closed under the agent by another chat opening pages (the limit holds a page for the whole load and the whole action)
	slowPath = new URL(second.url).pathname;
	await run('openChat', { chat: 'c3' });
	const racing = run('snapshot', { tab: second.tab, ...asA(second.chat) });

	await sleep(250);
	await run('open', { url: `${base}/race/other` });
	const raced = await racing;

	slowPath = '';
	check('another chat opening a page does not close a tab that is coming back from its address', raced.ok === true && (await all()).find((t) => t.tab === second.tab)?.loaded === true && (await all()).filter((t) => t.loaded).length <= 16, JSON.stringify(raced).slice(0, 200));
	await run('close', { tab: (await run('tabs')).tabs.find((t) => t.url.endsWith('/race/other')).tab });

	// going to a new address on a tab that is closed starts from an empty page: the old address (which the approval did not cover) is never fetched
	const dormant = (await all()).find((t) => !t.loaded);
	const oldPath = new URL(dormant.url).pathname;
	const hitsBefore = hits[oldPath] ?? 0;
	const went = await run('goto', { tab: dormant.tab, url: `${base}/new/address`, ...asA(dormant.chat) });

	check('go on a closed tab opens the new address and never the old one', went.ok === true && went.url === `${base}/new/address` && (hits[oldPath] ?? 0) === hitsBefore, JSON.stringify({ went, before: hitsBefore, after: hits[oldPath] }));

	// a pop-up belongs to the chat of the page that opened it, read when the page asked, even if that page is closed before the address check ends
	await run('openChat', { chat: 'c3' });
	const opener = await run('open', { url: `${base}/opener`, chat: 'c2', report: true });
	const ref = Number((await run('snapshot', { tab: opener.tab, ...asA('c2') })).items.find((i) => i.includes('pop')).match(/^\[(\d+)\]/)[1]);
	const clicking = run('click', { tab: opener.tab, ref, ...asA('c2') });

	await sleep(200);
	await run('close', { tab: opener.tab, ...asA('c2') });
	const clicked = await clicking;
	const popup = (await run('tabs', asA('c2'))).tabs.find((t) => t.url.endsWith('/popup-target'));

	check('a pop-up of a page that was closed meanwhile still belongs to its chat, and to no other', clicked.ok === true && Boolean(popup) && !(await run('tabs')).tabs.some((t) => t.url.endsWith('/popup-target')) && !(await run('tabs', asA('c1'))).tabs.some((t) => t.url.endsWith('/popup-target')), JSON.stringify(clicked).slice(0, 200));
	if (popup) await run('close', { tab: popup.tab, ...asA('c2') });

	// ---- what is saved ----
	await run('openChat', { chat: 'c1' });
	const secret = await run('open', { url: `${base}/save/me?token=SECRET123#frag` });
	const job = await run('open', { url: `${base}/job/tab?jobtoken=JOBSECRET`, hidden: true });

	await run('openChat', { chat: null });
	const dr = await run('open', { url: `${base}/draft/never-saved` });
	let saved = await settings();
	const text = JSON.stringify(saved);

	check('the file has the chats\' tabs as plain addresses', Boolean(saved?.c1 && saved?.c2 && saved?.c3) && saved.c1.tabs.every((t) => /^http:\/\/127\.0\.0\.1:\d+\/[^?#]*$/.test(t.url)), text?.slice(0, 300));
	check('no query string, fragment or token is in the file', !/SECRET|JOBSECRET|token|#frag|\?/.test(text), text);
	check('a job\'s tab and the new-chat page\'s tab are not in the file', !text.includes('/job/tab') && !text.includes('never-saved'));
	check('the file is for this user only and leaves no temp file', (fs.statSync(tabsFile).mode & 0o777) === 0o600 && fs.readdirSync(DATA).filter((n) => n.startsWith('browser-tabs.json')).length === 1);
	check('the active tab of each chat is kept', saved.c3.active === 5 && Number.isInteger(saved.c1.active));
	await run('close', { tab: secret.tab });
	await run('close', { tab: job.tab });
	await run('close', { tab: dr.tab });
	const keep = JSON.parse(JSON.stringify(await settings()));
	const c3Urls = keep.c3.tabs.map((t) => t.url);

	// ---- a restart ----
	await app.close();
	app = await launch();
	({ run } = brain(app));
	page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(2500);
	await app.evaluate(({}, [urlBase]) => { global.__desktop.makeBrowser({ network: { allow: (u) => u.startsWith(urlBase), proxy: false }, onLog: () => {} }); }, [base]);
	const back = (await run('tabs', asA('c3'))).tabs;

	check('after a restart c3 has the same tabs, none loaded yet', back.length === 6 && back.every((t) => t.loaded === false) && back.map((t) => t.url).join() === c3Urls.join(), JSON.stringify(back));
	await run('openChat', { chat: 'c3' });
	check('opening c3 loads only the tab it had in front', await until(async () => { const t = (await run('tabs')).tabs; return t.filter((x) => x.loaded).length === 1 && t.find((x) => x.loaded).url === c3Urls[5]; }), JSON.stringify((await run('tabs')).tabs));
	await run('openChat', { chat: 'c1' });
	check('another chat\'s tabs come back when its chat opens, and c3\'s page is not touched by it', (await run('tabs')).tabs.length === keep.c1.tabs.length && (await run('tabs', asA('c3'))).tabs.filter((t) => t.loaded).length === 1);
	const reload = await run('show-tab', { tab: (await run('tabs')).tabs.at(0).tab });

	check('a tab that was not loaded loads when the person picks it', reload.ok === true && await until(async () => (await run('tabs')).tabs.at(0).loaded === true));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	server.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
