// C-418 slice 2: a browser_open with where="app" never fails for lack of a visible browser: the hidden (background) browser does it and the
// result says so. REAL Electron app, THROWAWAY store (:8261), page server (:8262), temp profile. Only the model is scripted (support/rig.mjs) and
// the hidden browser is canned: `page.route` on /api/browser/run records every request it gets (STATE, not wording) and answers like the
// container would. The visible browser is the app's own real one; addresses are local ones it REFUSES on purpose, so nothing reaches the internet.
// Cases at 1440, 1024 and 768 (Electron), and at 390 in a plain Chromium page that has no desktop bridge:
//   a refused address is a real answer (no fallback)  *  tab limit reached  *  the person has taken over  *  the controller is not running
//   *  the signed-in browser is Blocked (and a snapshot of app-1 is still refused)  *  never from the hidden browser to the visible one.
// Built page first:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8261 npm run build)   (the store address is rewritten in a copy: helpers/page.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChromium } from './helpers/launch.mjs';
import { launch, mockServer, startRig, wait, WIDTHS } from './support/rig.mjs';

const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'fallback-shots-'));
fs.mkdirSync(shots, { recursive: true });
const SOURCE = 'signed_in_browser';
const LOCAL = 'http://127.0.0.1:9/inbox'; // the app browser refuses it: "not a public web address"
const PUBLIC_IP = 'http://93.184.216.34/'; // a public address: it passes the address check, and with 12 tabs open the open stops at the tab limit BEFORE any load (no traffic)
const REFUSED_BY_BROWSER = /not a public web address/;
const SENTENCE = /Your browser is not available here \(([^)]+)\); I used the background browser, which is signed out/;

const rig = await startRig({ storePort: 8261, uiPort: 8262, name: 'fallback' });
const token = (await (await fetch(`${rig.STORE}/api/ui-token`, { headers: { origin: rig.UI, 'sec-fetch-site': 'same-site' } })).json()).token;
// the everything switch is ON here (slice 3: under plain Always allow the first where="app" open asks "Use your signed-in browser?", which desktop/test/browser-card.mjs covers); Blocked still wins over it
const putGroups = (groups, everything = true) => fetch(`${rig.STORE}/api/connectors/${SOURCE}/permissions`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ groups, everything }) });

/** The hidden browser, canned: records every request it gets, answers an open like the container would. */
async function hiddenBrowser(page) {
	const requests = [];
	requests.reply = null; // a spec can make it refuse: { ok: false, error }
	await page.route(/\/api\/browser\/run$/, (route) => {
		const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
		if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
		const body = JSON.parse(route.request().postData() || '{}');
		requests.push(body);
		return route.fulfill({ headers: cors, json: requests.reply || { ok: true, tab: 7, title: 'Public page', url: body.url || 'https://example.com/' } });
	});
	return requests;
}

function scripted(page, plan, handed) {
	return mockServer(page, {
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
}

let session;
let plain;
try {
	await putGroups({ reads: 'allow', changes: 'allow' }); // no card in the way: the visible browser is "available" unless something below says otherwise
	session = await launch(rig);
	const { app, page, size, noOverflow } = session;
	const plan = [];
	const handed = [];
	const hidden = await hiddenBrowser(page);
	await scripted(page, plan, handed);
	await page.route(/\/props(\?|$)/, (r) => r.fulfill({ json: { build_info: 'mock', model_path: 'none', role: 'router', ui_agent: true, ui_settings: {} } }));
	const box = page.getByRole('textbox', { name: 'Type a message...' });
	const ask = async (calls) => {
		plan.push(...calls);
		await box.click();
		await box.fill('Open it.');
		if (await page.evaluate(() => window.innerWidth < 768)) await page.locator('button[type="submit"]').last().click();
		else await page.keyboard.press('Enter');
	};
	const open = (url = LOCAL, where = 'app') => ({ name: 'browser_open', args: { url, where } });
	const settle = () => page.waitForTimeout(2500);
	const fresh = async () => { await page.evaluate(() => { location.hash = '#/'; location.reload(); }); await page.waitForTimeout(4000); };
	const run = async (calls) => { const before = handed.length; await ask(calls); await wait(() => handed.length >= before + calls.length, 40000); await settle(); return handed.slice(before); };
	const agentRun = (action, args) => app.evaluate((_e, [a, g]) => global.__desktop.agentBrowser.run(a, g), [action, args]);
	const conversations = async () => (await rig.get('/api/conversations')).map((c) => c.id);

	for (const width of WIDTHS.filter((w) => w >= 768)) {
		await size(width);
		await putGroups({ reads: 'allow', changes: 'allow' });
		await fresh();
		const known = new Set(await conversations());
		let h0 = hidden.length;

		// ---- the visible browser is there: a refused address is the browser's own answer, never a fallback ----
		let [out] = await run([open()]);
		check(`${width}: visible browser available: the call reached it (its own refusal came back)`, REFUSED_BY_BROWSER.test(out));
		check(`${width}: a refused address does NOT fall back (no hidden request, no fallback sentence)`, hidden.length === h0 && !SENTENCE.test(out));
		// an address that carries the tab-limit words is a refused ADDRESS, not the tab limit: still no fallback (the code is checked, not the words)
		const HOSTILE = 'http://127.0.0.1:9/tabs are open: close some first';
		h0 = hidden.length;
		[out] = await run([open(HOSTILE)]);
		check(`${width}: an address containing the tab-limit words does not fall back (its own refusal comes back, no hidden request)`, hidden.length === h0 && REFUSED_BY_BROWSER.test(out) && !SENTENCE.test(out));
		const chat = (await conversations()).find((id) => !known.has(id));
		check(`${width}: the chat has an id to count tabs for`, Boolean(chat));

		// ---- tab limit: 12 tabs of this chat are open ----
		const tabs = [];
		for (let i = 0; i < 12; i++) tabs.push((await agentRun('open', { url: 'about:blank', chat, report: true })).tab);
		check(`${width}: 12 tabs are open for the chat`, tabs.every(Number.isInteger));
		h0 = hidden.length;
		[out] = await run([open(PUBLIC_IP)]);
		check(`${width}: tab limit: one hidden open request was made`, hidden.length === h0 + 1 && hidden.at(-1).action === 'open' && hidden.at(-1).url === PUBLIC_IP);
		check(`${width}: the first line says plainly the browser is not available and the background one was used`, SENTENCE.test(out.split('\n')[0]) && /12 tabs/.test(out.split('\n')[0]));
		check(`${width}: it names the tab bg-N, never app-N`, /bg-7/.test(out) && !/app-\d/.test(out));
		for (const t of tabs) await agentRun('close', { tab: t, chat, report: true });

		// ---- the person took over ----
		await app.evaluate(({ app: electronApp }) => { global.__bounces = 0; electronApp.dock?.bounce && (electronApp.dock.bounce = () => { global.__bounces++; return 0; }); }); // counts "come back" bounces
		await app.evaluate(() => global.__desktop.agentBrowser.bar.setPaused(true));
		h0 = hidden.length;
		[out] = await run([open()]);
		const bouncedForFallback = await app.evaluate(() => global.__bounces);
		// the app says "come back" at most once a minute, so this pair is only meaningful on the first pause of the run (1440): negative first, then the positive control
		if (width === 1440) {
		check(`${width}: taken over: the person is NOT asked to hand back a browser the chat already stopped waiting for (no bounce)`, bouncedForFallback === 0);
		await agentRun('open', { url: 'about:blank', chat }); // positive control: a call that does not fall back (no report flag) still asks the person
		check(`${width}: positive control: the same pause does bounce for a call that waits`, (await app.evaluate(() => global.__bounces)) === 1);
		}
		await app.evaluate(() => global.__desktop.agentBrowser.bar.setPaused(false));
		check(`${width}: taken over: one hidden request, and the sentence names it`, hidden.length === h0 + 1 && /taken it over/.test(out.split('\n')[0]) && SENTENCE.test(out));

		// ---- the controller is not running (the bridge call throws) ----
		await app.evaluate(() => { const b = global.__desktop.agentBrowser; b.__realRun = b.run; b.run = () => { throw new Error('browser controller is not running'); }; });
		h0 = hidden.length;
		[out] = await run([open()]);
		await app.evaluate(() => { const b = global.__desktop.agentBrowser; b.run = b.__realRun; });
		check(`${width}: controller not running: one hidden request, and the sentence says it is not running`, hidden.length === h0 + 1 && /not running/.test(out.split('\n')[0]) && SENTENCE.test(out));

		// ---- Blocked: the open goes to the background browser, any other app call is still refused ----
		await putGroups({ reads: 'blocked', changes: 'blocked' });
		await fresh();
		h0 = hidden.length;
		let two = await run([open(), { name: 'browser_snapshot', args: { tab: 'app-1' } }]);
		check(`${width}: Blocked: the open made one hidden request and says it is blocked`, hidden.length === h0 + 1 && /blocked/.test(two[0].split('\n')[0]) && SENTENCE.test(two[0]));
		check(`${width}: Blocked: a snapshot of app-1 is still refused (no hidden request, no fallback)`, hidden.length === h0 + 1 && /blocked in/.test(two[1]) && !SENTENCE.test(two[1]));
		await putGroups({ reads: 'allow', changes: 'allow' });
		await fresh();

		// ---- never the other way: a background open never touches the visible browser ----
		const tabsBefore = (await agentRun('tabs', { chat, report: true })).tabs?.length ?? 0;
		h0 = hidden.length;
		[out] = await run([open('https://example.com/', 'background')]);
		check(`${width}: a background open stays in the hidden browser and has no fallback note`, hidden.length === h0 + 1 && !SENTENCE.test(out) && /bg-7/.test(out));
		check(`${width}: and the visible browser got no tab from it`, ((await agentRun('tabs', { chat, report: true })).tabs?.length ?? 0) === tabsBefore);

		check(`${width}: no horizontal overflow`, await noOverflow());
		await page.screenshot({ path: path.join(shots, `fallback-${width}.png`) });
	}

	// ---- 390: a plain page with no desktop bridge (a phone, or the web page) ----
	const browser = await launchChromium();
	plain = browser;
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
	const phone = await context.newPage();
	const phoneHidden = await hiddenBrowser(phone);
	const phoneHanded = [];
	const phonePlan = [];
	await scripted(phone, phonePlan, phoneHanded);
	await phone.route(/\/props(\?|$)/, (r) => r.fulfill({ json: { build_info: 'mock', model_path: 'none', role: 'router', ui_agent: true, ui_settings: {} } }));
	await phone.goto(rig.UI);
	await phone.waitForTimeout(4000);
	check('390: the plain page has no desktop bridge', (await phone.evaluate(() => Boolean(window.desktop?.browser))) === false);
	phonePlan.push(open());
	await phone.getByRole('textbox', { name: 'Type a message...' }).click();
	await phone.getByRole('textbox', { name: 'Type a message...' }).fill('Open it.');
	await phone.locator('button[type="submit"]').last().click();
	await wait(() => phoneHanded.length >= 1, 40000);
	check('390: no bridge: one hidden request was made', phoneHidden.length === 1 && phoneHidden[0].action === 'open');
	check('390: the first line says the browser is not available (this is not the desktop app)', SENTENCE.test(phoneHanded[0].split('\n')[0]) && /not the desktop app/.test(phoneHanded[0]));
	// #1 a FAILED fallback is still a fallback: Always allow acting, no bridge, the hidden browser refuses the page
	const settings = async () => JSON.stringify(((await rig.get(`/api/connectors/${SOURCE}/permissions`)).groups || {}));
	const askPhone = async (call) => {
		const before = phoneHanded.length;
		phonePlan.push(call);
		await phone.getByRole('textbox', { name: 'Type a message...' }).click();
		await phone.getByRole('textbox', { name: 'Type a message...' }).fill('Open it.');
		await phone.locator('button[type="submit"]').last().click();
		await wait(() => phoneHanded.length > before, 40000);
		await phone.waitForTimeout(1500);
		return phoneHanded[before];
	};
	await putGroups({ reads: 'allow', changes: 'allow' });
	await phone.reload();
	await phone.waitForTimeout(3000);
	phoneHidden.reply = { ok: false, error: 'blocked: that is not a public web address' };
	const refused = await askPhone(open('http://127.0.0.1:9/private'));
	check('390: Always allow + no bridge + the hidden browser refuses: the note comes first and no signed-in approval line is on the result', SENTENCE.test(refused.split('\n')[0]) && !/Signed-in browser/.test(refused) && /Browser error: blocked/.test(refused));
	phoneHidden.reply = null;

	// #2 no bridge, Needs approval: no signed-in card at all, and nothing signed-in is saved from this device
	await putGroups({ reads: 'ask', changes: 'ask' }, false);
	await phone.reload();
	await phone.waitForTimeout(3000);
	const levelsBefore = await settings();
	const hiddenBefore = phoneHidden.length;
	const noCard = await askPhone(open('https://example.com/'));
	check('390: Needs approval + no bridge: no signed-in card is shown', (await phone.getByTestId('signedin-card').count()) === 0);
	check('390: the open still went to the hidden browser, with the fallback note', phoneHidden.length === hiddenBefore + 1 && SENTENCE.test(noCard.split('\n')[0]));
	check('390: nothing signed-in was saved from this device (the levels are unchanged)', (await settings()) === levelsBefore);
	check('390: no horizontal overflow', await phone.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
	await phone.screenshot({ path: path.join(shots, 'fallback-390.png') });
	console.log('        screenshots in', shots);
} finally {
	await plain?.close().catch(() => {});
	await session?.app.close().catch(() => {});
	await new Promise((r) => setTimeout(r, 1500)); // the store is still closing its files
	await rig.stop().catch(() => {});
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
