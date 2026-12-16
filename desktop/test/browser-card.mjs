// C-418 slice 3: the card "Use your signed-in browser?" before a page open (where="app") that Always allow would run silently.
// REAL Electron app, THROWAWAY store (:8271), page server (:8272), temp profile. Only the model is scripted (support/rig.mjs) and the hidden browser is canned:
// `page.route` on /api/browser/run records every request (STATE, not wording). The visible browser is the app's own real one; the address is a local one it REFUSES
// on purpose ("not a public web address"), so nothing reaches the internet, and that refusal in the tool result is the proof the call went on to the visible browser.
// Per width (1440, 1024, 768, 390 in the Electron window; and a plain Chromium page at 390 with no desktop bridge):
//   Always allow acting asks (and the old card does not)  *  Allow once asks again  *  Allow for this chat: no second card, the line shows, a new chat asks again
//   *  my-browser words (typed, not negated): no card  *  the everything switch: no card  *  a REAL tab in the chat does not skip the card  *  a long host name stays inside the card  *  Use the background browser: one hidden request
//   *  Needs approval: only the OLD card (nobody is asked twice)  *  Blocked: no card, hidden browser  *  the card: no overflow, buttons at least 44 px on touch widths.
// Built page first:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8271 npm run build)   (the store address is rewritten in a copy: helpers/page.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChromium } from './helpers/launch.mjs';
import { launch, mockServer, startRig, wait, WIDTHS } from './support/rig.mjs';

const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'card-shots-'));
fs.mkdirSync(shots, { recursive: true });
const SOURCE = 'signed_in_browser';
const LOCAL = 'http://127.0.0.1:9/inbox'; // the app browser refuses it: "not a public web address"
const REFUSED_BY_BROWSER = /not a public web address/;
const SENTENCE = /Your browser is not available here \(([^)]+)\); I used the background browser, which is signed out/;

const rig = await startRig({ storePort: 8271, uiPort: 8272, name: 'browser-card' });
const token = (await (await fetch(`${rig.STORE}/api/ui-token`, { headers: { origin: rig.UI, 'sec-fetch-site': 'same-site' } })).json()).token;
const put = (body) => fetch(`${rig.STORE}/api/connectors/${SOURCE}/permissions`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(body) });
const putGroups = (groups, everything = false) => put({ groups, everything });

async function hiddenBrowser(page) {
	const requests = [];
	await page.route(/\/api\/browser\/run$/, (route) => {
		const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
		if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
		const body = JSON.parse(route.request().postData() || '{}');
		requests.push(body);
		return route.fulfill({ headers: cors, json: { ok: true, tab: 7, title: 'Public page', url: body.url || 'https://example.com/' } });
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

const open = (url = LOCAL, where = 'app') => ({ name: 'browser_open', args: { url, where } });
const props = (r) => r.fulfill({ json: { build_info: 'mock', model_path: 'none', role: 'router', ui_agent: true, ui_settings: {} } });

let session;
let plain;
try {
	await putGroups({ reads: 'allow', changes: 'allow' });
	session = await launch(rig);
	const { app, page, size, noOverflow } = session;
	const plan = [];
	const handed = [];
	const hidden = await hiddenBrowser(page);
	await scripted(page, plan, handed);
	await page.route(/\/props(\?|$)/, props);
	const box = page.getByRole('textbox', { name: 'Type a message...' });
	const ask = async (calls, text = 'Open it.') => {
		plan.push(...calls);
		await box.click();
		await box.fill(text);
		if (await page.evaluate(() => window.innerWidth < 768)) await page.locator('button[type="submit"]').last().click();
		else await page.keyboard.press('Enter');
	};
	const card = page.getByTestId('signedin-use-card');
	const oldCard = page.getByTestId('signedin-card');
	const settle = () => page.waitForTimeout(2500);
	const fresh = async () => { await page.evaluate(() => { location.hash = '#/'; location.reload(); }); await page.waitForTimeout(4000); };
	const waitCard = (locator = card) => locator.first().waitFor({ timeout: 20000 }).then(() => true, () => false);
	/** a call that must run with NO card: waits for the model to be handed the result, then looks that no card ever showed */
	const runQuiet = async (calls, text) => { const before = handed.length; await ask(calls, text); await wait(() => handed.length >= before + calls.length, 40000); await settle(); return handed.slice(before); };
	/** a call that must show the card: asks, waits for the card, answers with `button`, waits for the result */
	const runCard = async (button, calls = [open()], text) => {
		const before = handed.length;
		await ask(calls, text);
		const shown = await waitCard();
		const old = await oldCard.count();
		if (shown) await page.getByTestId(button).click();
		await wait(() => handed.length >= before + calls.length, 40000);
		await settle();
		return { shown, old, out: handed.slice(before) };
	};
	const agentRun = (action, args) => app.evaluate((_e, [a, g]) => global.__desktop.agentBrowser.run(a, g), [action, args]);
	const conversations = async () => (await rig.get('/api/conversations')).map((c) => c.id);
	const reset = async () => { await putGroups({ reads: 'allow', changes: 'allow' }); await fresh(); };

	for (const width of WIDTHS) {
		await size(width);
		await reset();
		const known = new Set(await conversations());
		let h0 = hidden.length;
		const tag = (s) => `${width}: ${s}`;

		// ---- Always allow acting: the card asks, the old card does not ----
		let out;
		let r = await runCard('signedin-use-once');
		check(tag('Always allow acting: the card "Use your signed-in browser?" shows'), r.shown);
		check(tag('the old signed-in card is not shown with it'), r.old === 0);
		check(tag('Allow once: the call went on to the visible browser (its own refusal came back), no hidden request'), REFUSED_BY_BROWSER.test(r.out[0]) && hidden.length === h0);
		const chat = (await conversations()).find((id) => !known.has(id));
		check(tag('the chat has an id'), Boolean(chat));
		// a REAL tab in the person's browser, opened for this chat (an agent open, as a job or an earlier turn would): it must never make the answer permanent
		const realTab = await agentRun('open', { url: 'about:blank', chat, report: true });
		check(tag('a real tab is open in this chat'), Number.isInteger(realTab.tab) && ((await agentRun('tabs', { chat, report: true })).tabs ?? []).length >= 1);

		// the card at this width: one question, three buttons inside the window, 44 px tall on touch widths (shown again, so it can be measured)
		await ask([open()]);
		await waitCard();
		const geo = await page.evaluate(() => {
			const ids = ['signedin-use-once', 'signedin-use-chat', 'signedin-use-bg'];
			const rects = ids.map((id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect());
			return { ok: rects.every(Boolean), h: rects.map((x) => x && Math.round(x.height)), inside: rects.every((x) => x && x.left >= 0 && x.right <= window.innerWidth), text: document.querySelector('[data-testid="signedin-use-card"]')?.textContent };
		});
		check(tag('Allow once keeps nothing: with a real tab open, the same chat is asked again'), geo.ok);
		check(tag('the card: three buttons, all inside the window'), geo.ok && geo.inside && geo.text === 'Use your signed-in browser?');
		check(tag('the card: buttons at least 44 px tall on touch widths'), width >= 1024 || geo.h.every((h) => h >= 44));
		check(tag('the card: no horizontal overflow'), await noOverflow());
		await page.screenshot({ path: path.join(shots, `card-${width}.png`) });

		// ---- Allow for this chat: no second card; the line shows; a new chat asks again ----
		const before = handed.length;
		await page.getByTestId('signedin-use-chat').click();
		await wait(() => handed.length > before, 40000);
		await settle();
		check(tag('Allow for this chat: the call went on to the visible browser'), REFUSED_BY_BROWSER.test(handed.at(-1)));
		check(tag('the line "allowed in this chat" shows above the message box'), (await page.getByTestId('signedin-use-on').count()) === 1);
		out = await runQuiet([open()]);
		check(tag('a second where="app" open in the same chat shows no card and reaches the visible browser'), REFUSED_BY_BROWSER.test(out[0]) && (await card.count()) === 0);
		await page.getByTestId('signedin-use-ask-again').click();
		check(tag('Ask again ends it'), (await page.getByTestId('signedin-use-on').count()) === 0);
		// the grant again, then a reload IN PLACE (same chat, its real tab still open): the grant is gone and the card asks
		r = await runCard('signedin-use-chat');
		await page.evaluate(() => location.reload());
		await page.waitForTimeout(4000);
		check(tag('after a reload of the same chat (real tab still open) the grant is gone'), (await page.getByTestId('signedin-use-on').count()) === 0);
		r = await runCard('signedin-use-once');
		check(tag('and the same chat is asked again'), r.shown);
		await page.evaluate(() => { location.hash = '#/'; });
		await page.waitForTimeout(1500);
		await page.getByTestId('signedin-use-ask-again').click({ timeout: 500 }).catch(() => {});
		r = await runCard('signedin-use-chat');
		check(tag('another chat (no reload) is asked again'), r.shown);
		await fresh();
		r = await runCard('signedin-use-once');
		check(tag('after a reload the chat is asked again'), r.shown);

		// ---- skip rules ----
		r = await runCard('signedin-use-once', [open()], "please do NOT use my browser");
		check(tag('a negated "my browser" still asks'), r.shown);
		out = await runQuiet([open()], 'please open it in my browser');
		check(tag('the person says "my browser": no card'), REFUSED_BY_BROWSER.test(out[0]) && (await card.count()) === 0);
		r = await runCard('signedin-use-once', [open()], 'open it in the browser');
		check(tag('negative control: "the browser" alone still asks'), r.shown);
		await putGroups({ reads: 'allow', changes: 'allow' }, true);
		await fresh();
		out = await runQuiet([open()]);
		check(tag('the everything switch is on: no card'), REFUSED_BY_BROWSER.test(out[0]) && (await card.count()) === 0);
		await reset();

		// a long host name stays inside the card, at this width
		const LONG = `http://${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.example.com/`;
		await ask([open(LONG)]);
		await waitCard();
		const fits = await page.evaluate(() => { const el = document.querySelector('[data-testid="signedin-use-line"]'); const r = el?.getBoundingClientRect(); return Boolean(r) && r.right <= window.innerWidth && r.left >= 0; });
		check(tag('a very long host name wraps inside the card (no overflow)'), fits && (await noOverflow()));
		await page.getByTestId('signedin-use-once').click();
		await wait(() => handed.length > 0, 40000);
		await settle();
		for (const t of (await agentRun('tabs', { chat, report: true })).tabs ?? []) await agentRun('close', { tab: t.tab, chat, report: true });
		await fresh();

		// ---- Use the background browser ----
		h0 = hidden.length;
		r = await runCard('signedin-use-bg');
		check(tag('Use the background browser: one hidden open request'), r.shown && hidden.length === h0 + 1 && hidden.at(-1).action === 'open');
		check(tag('its result starts with the plain note, and says the person chose it'), SENTENCE.test(r.out[0].split('\n')[0]) && /the person chose the background browser/.test(r.out[0]));
		check(tag('and no app tab was made, no "allowed" line on the result'), !/app-\d/.test(r.out[0]) && !/Signed-in browser/.test(r.out[0]));

		// ---- Needs approval: only the OLD card ----
		await putGroups({ reads: 'ask', changes: 'ask' });
		await fresh();
		await ask([open()]);
		const oldShown = await waitCard(oldCard);
		check(tag('Needs approval: the existing card shows'), oldShown);
		check(tag('and the new card does not (nobody is asked twice)'), (await card.count()) === 0);
		await page.getByTestId('permission-deny').click();
		await wait(() => handed.length > 0, 20000);
		await settle();

		// ---- Blocked: no card, the hidden browser does it ----
		await putGroups({ reads: 'blocked', changes: 'blocked' });
		await fresh();
		h0 = hidden.length;
		out = await runQuiet([open()]);
		check(tag('Blocked: no card, one hidden request, and the note says blocked'), (await card.count()) === 0 && hidden.length === h0 + 1 && /blocked/.test(out[0].split('\n')[0]) && SENTENCE.test(out[0]));
		check(tag('no horizontal overflow at the end'), await noOverflow());
	}

	// ---- a plain page with no desktop bridge (a phone, or the web page): no card at all ----
	const browser = await launchChromium();
	plain = browser;
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
	const phone = await context.newPage();
	const phoneHidden = await hiddenBrowser(phone);
	const phoneHanded = [];
	const phonePlan = [];
	await scripted(phone, phonePlan, phoneHanded);
	await phone.route(/\/props(\?|$)/, props);
	await putGroups({ reads: 'allow', changes: 'allow' });
	await phone.goto(rig.UI);
	await phone.waitForTimeout(4000);
	check('390 plain: no desktop bridge', (await phone.evaluate(() => Boolean(window.desktop?.browser))) === false);
	phonePlan.push(open());
	await phone.getByRole('textbox', { name: 'Type a message...' }).click();
	await phone.getByRole('textbox', { name: 'Type a message...' }).fill('Open it.');
	await phone.locator('button[type="submit"]').last().click();
	await wait(() => phoneHanded.length >= 1, 40000);
	await phone.waitForTimeout(1500);
	check('390 plain: no card (there is no signed-in browser to ask about)', (await phone.getByTestId('signedin-use-card').count()) === 0);
	check('390 plain: one hidden request, with the not-the-desktop-app note', phoneHidden.length === 1 && SENTENCE.test(phoneHanded[0].split('\n')[0]) && /not the desktop app/.test(phoneHanded[0]));
	check('390 plain: no horizontal overflow', await phone.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
	console.log('        screenshots in', shots);
} finally {
	await plain?.close().catch(() => {});
	await session?.app.close().catch(() => {});
	await new Promise((r) => setTimeout(r, 1500));
	await rig.stop().catch(() => {});
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
