// C-137: the signed-in browser has the same three-mode approval as every other tool: Allow once, Always allow, Reject, and the same three
// settings (Blocked / Needs approval / Always allow) on the Browser sign-ins page. REAL Electron app, THROWAWAY store (:8251), page server
// (:8252), temp profile and data folder. Only the model is canned (support/rig.mjs): it asks to open a page in the person's signed-in browser
// (where="app"). The address is one the app browser REFUSES on purpose (the local network), so the spec never reaches the internet, and the
// refusal text in the tool result is the proof that the call really went on to the browser: a call that was rejected or blocked never shows it.
// STATE, not wording: data-testid and data-setting, the store's own answer, and what the model was handed back.
// Built page first:  (cd ui/apps/chat && npm run build)   (the store address is rewritten in a copy: helpers/page.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, mockServer, startRig, wait, WIDTHS } from './support/rig.mjs';

const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'signedin-shots-'));
fs.mkdirSync(shots, { recursive: true });
const SOURCE = 'signed_in_browser';
const URL_APP = 'http://127.0.0.1:9/inbox'; // the app browser refuses it: "not a public web address"
const REFUSED_BY_BROWSER = /not a public web address/;

const rig = await startRig({ storePort: 8251, uiPort: 8252, name: 'signedin' });
const sourceEntry = async () => ((await rig.get('/api/connectors/permissions')).connectors || {})[SOURCE];
const detail = () => rig.get(`/api/connectors/${SOURCE}/permissions`);
const putGroups = (groups) => fetch(`${rig.STORE}/api/connectors/${SOURCE}/permissions`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ groups }) });
const levels = async () => { const d = await detail(); return { reads: d.groups.reads.setting, changes: d.groups.changes.setting }; };
const token = (await (await fetch(`${rig.STORE}/api/ui-token`, { headers: { origin: rig.UI, 'sec-fetch-site': 'same-site' } })).json()).token;

let session;
try {
	session = await launch(rig);
	const { app, page, size, noOverflow } = session;
	const plan = [];
	const handed = []; // every tool result the model was handed back, in order
	const server = await mockServer(page, {
		toolServer: () => ({ error: 'no server tools in this spec' }),
		modelReply: (n, body) => {
			const last = body.messages[body.messages.length - 1];
			if (last?.role === 'tool') {
				handed.push(typeof last.content === 'string' ? last.content : JSON.stringify(last.content));
				if (plan.length) return { call: plan.shift() };
				return { text: 'Done.' };
			}
			return plan.length ? { call: plan.shift() } : { text: 'Nothing to do.' };
		}
	});
	// the model server says this app may use tools (--ui-agent): the app's own tools (the browser ones) are offered with no server tools at all
	await page.route(/\/props(\?|$)/, (r) => r.fulfill({ json: { build_info: 'mock', model_path: 'none', role: 'router', ui_agent: true, ui_settings: {} } }));
	await page.reload();
	await page.waitForTimeout(4000);
	const box = page.getByRole('textbox');
	const ask = async (calls) => {
		plan.push(...calls);
		await box.click();
		await box.fill('Open my inbox.');
		if (await page.evaluate(() => window.innerWidth < 768)) await page.locator('button[type="submit"]').last().click();
		else await page.keyboard.press('Enter');
	};
	const open = (url = URL_APP) => ({ name: 'browser_open', args: { url, where: 'app' } });
	const card = page.getByTestId('signedin-card');
	const waitCard = () => card.first().waitFor({ timeout: 20000 }).then(() => true, () => false);
	const handedCount = () => handed.length;
	const settle = (ms = 2500) => page.waitForTimeout(ms);
	const inbox = () => page.evaluate(() => document.body.innerText);

	await size(1440);
	await page.reload();
	await page.waitForTimeout(3000);

	// ---- the setting: it exists, it starts at Needs approval, it is the store's ----
	const start = await detail();
	check('the setting exists in the store and starts at Needs approval, for reading AND for acting', start.groups?.changes?.setting === 'ask' && start.groups?.reads?.setting === 'ask' && start.tools.length > 0);
	check('nothing is stored yet (a default is not a saved choice)', (await sourceEntry()) === undefined || Object.keys((await sourceEntry()).groups).length === 0);

	// ---- Reject: the use ends at once and the model is told ----
	let before = handedCount();
	await ask([open(), open('http://127.0.0.1:9/again')]);
	const firstCard = await waitCard();
	check('Needs approval: the call paused on the three-mode card', firstCard);
	check('it offers Allow once, Always allow and Reject', (await page.getByTestId('permission-allow-once').count()) === 1 && (await page.getByTestId('signedin-always').count()) === 1 && (await page.getByTestId('permission-deny').count()) === 1);
	check('it is one short line (no Can/Cannot lists, no site list)', (await page.getByTestId('signedin-line').innerText()).length < 120 && (await page.getByTestId('signedin-card').count()) === 1);
	check('the line names the site (127.0.0.1)', /127\.0\.0\.1/.test(await page.getByTestId('signedin-line').innerText()));
	check('nothing ran while it waits', handedCount() === before);
	await page.screenshot({ path: path.join(shots, 'card-1440.png') });
	await page.getByTestId('permission-deny').click();
	await wait(() => handedCount() >= before + 2, 30000);
	check('Reject: the model was told it was refused and nothing was read', handed.slice(before).every((t) => /rejected/i.test(t) && !REFUSED_BY_BROWSER.test(t)));
	check('the second call in the same run was refused without asking again', (await card.count()) === 0 && handedCount() === before + 2);
	check('Reject saved nothing', JSON.stringify(await levels()) === JSON.stringify({ reads: 'ask', changes: 'ask' }));
	await settle();

	// ---- Allow once: it runs, the chat says what was approved, and it is not remembered ----
	before = handedCount();
	await ask([open()]);
	await waitCard();
	await page.getByTestId('permission-allow-once').click();
	await wait(() => handedCount() > before, 30000);
	check('Allow once: the call went on to the browser', REFUSED_BY_BROWSER.test(handed[before]));
	check('the result starts with what was approved', /^\[Signed-in browser, allowed once/.test(handed[before]));
	check('Allow once saved nothing', JSON.stringify(await levels()) === JSON.stringify({ reads: 'ask', changes: 'ask' }));
	await settle();
	before = handedCount();
	await ask([open()]);
	check('the next run asks again', await waitCard());

	// ---- Always allow: the one setting, for the signed-in browser only ----
	const others = JSON.stringify(Object.entries((await rig.get('/api/connectors/permissions')).connectors || {}).filter(([k]) => k !== SOURCE));
	const alwaysText = await page.getByTestId('signedin-always').innerText();
	await page.getByTestId('signedin-always').click();
	await wait(() => handedCount() > before, 30000);
	check('Always allow: this call ran', REFUSED_BY_BROWSER.test(handed[before]) && /always allowed/.test(handed[before]));
	check('the card said it covers acting, and the store now says acting and reading are Always allow', JSON.stringify(await levels()) === JSON.stringify({ reads: 'allow', changes: 'allow' }) && /acting/i.test(alwaysText));
	check('and nothing else changed (no other connector was touched)', JSON.stringify(Object.entries((await rig.get('/api/connectors/permissions')).connectors || {}).filter(([k]) => k !== SOURCE)) === others);
	await settle();
	before = handedCount();
	await ask([open('http://127.0.0.1:9/other-site')]);
	await wait(() => handedCount() > before, 30000);
	check('the next call, on another address, runs with no card, and says it was your setting', (await card.count()) === 0 && REFUSED_BY_BROWSER.test(handed[before]) && /in your settings/.test(handed[before]));
	await settle();

	// ---- a tab of the signed-in browser: reading, acting and running code are three different questions ----
	await putGroups({ reads: 'ask', changes: 'ask' });
	// an agent's call carries the chat it is for and reaches only that chat's tabs (C-386): this chat owns the tab the calls below drive
	const AGENT_CHAT = 'signedin-spec-chat';
	const agentRun = (action, args) => app.evaluate((_e, [a, g]) => global.__desktop.agentBrowser.run(a, g), [action, { chat: AGENT_CHAT, report: true, ...args }]);
	const tabId = (await agentRun('open', { url: 'about:blank' })).tab;
	const tabName = `app-${tabId}`;
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	before = handedCount();
	await ask([{ name: 'browser_snapshot', args: { tab: tabName } }]);
	check('a snapshot of one of your tabs asks (the tab number is gated, not just an open)', await waitCard());
	check('it is a read card: it says Always allow reading', /reading/i.test(await page.getByTestId('signedin-always').innerText()));
	await page.getByTestId('signedin-always').click();
	await wait(() => handedCount() > before, 30000);
	check('Always allow reading: the snapshot ran', /^\[Signed-in browser, always allowed/.test(handed[before]) && !/rejected|blocked/i.test(handed[before]));
	check('and saved ONLY the reading level (acting still asks)', JSON.stringify(await levels()) === JSON.stringify({ reads: 'allow', changes: 'ask' }));
	await settle();
	before = handedCount();
	await ask([{ name: 'browser_snapshot', args: { tab: tabName } }]);
	await wait(() => handedCount() > before, 30000);
	check('the next read runs with no card', (await card.count()) === 0 && /in your settings/.test(handed[before]));
	await settle();
	before = handedCount();
	await ask([{ name: 'browser_click', args: { tab: tabName, ref: 1 } }]);
	check('a click on the same tab still asks, and says what Always allow covers', (await waitCard()) && /acting/i.test(await page.getByTestId('signedin-always').innerText()));
	await page.getByTestId('permission-deny').click();
	await wait(() => handedCount() > before, 30000);
	check('a rejected click did nothing', /rejected/i.test(handed[before]));
	await settle();
	await putGroups({ reads: 'allow', changes: 'allow' });
	before = handedCount();
	await ask([{ name: 'browser_eval', args: { tab: tabName, js: 'document.title' } }]);
	check('running code asks even when acting is Always allow', await waitCard());
	check('its card says it can read and send anything, and has no Always allow button', /Run code/.test(await page.getByTestId('signedin-line').innerText()) && (await page.getByTestId('signedin-always').count()) === 0);
	await page.getByTestId('permission-allow-once').click();
	await wait(() => handedCount() > before, 30000);
	check('Allow once ran the code, and nothing was remembered about code', /running code/.test(handed[before]) && JSON.stringify(await levels()) === JSON.stringify({ reads: 'allow', changes: 'allow' }));
	await settle();

	// the desktop itself refuses a call approved for one site when the tab is on another (a redirect, or a page that moved on its own)
	const drive = (action, extra) => agentRun(action, { tab: tabId, ...extra });
	const moved = await drive('snapshot', { expectHost: 'bank.test' });
	check('a call approved for bank.test is refused on a tab that is somewhere else, and nothing of the page is returned', moved.ok === false && /Nothing was done or read/.test(moved.error) && moved.items === undefined && moved.text === undefined);
	const clicked = await drive('click', { ref: 1, expectHost: 'bank.test' });
	check('a click is refused for the same reason (not because the element is missing)', clicked.ok === false && /Nothing was done or read/.test(clicked.error));
	const touched = await drive('eval', { js: "document.title = 'TOUCHED'; 1", expectHost: 'bank.test' });
	check('an eval is refused BEFORE it runs: the page was not changed by it', touched.ok === false && (await drive('eval', { js: 'document.title', expectHost: '' })).result !== 'TOUCHED');
	check('the same call for the page it IS on (no site) goes through', (await drive('snapshot', { expectHost: '' })).ok === true);
	check('a call that carries no approved site (a scheduled job) is not held back', (await drive('snapshot', {})).ok === true);

	// the chat scope (#813): the site check above is not what refuses these, the chat is
	const noChat = await app.evaluate((_e, id) => global.__desktop.agentBrowser.run('snapshot', { report: true, tab: id, expectHost: '' }), tabId);
	check('an agent call with no chat id is refused, and nothing of the page is returned', noChat.ok === false && /has to say which chat/.test(noChat.error) && noChat.items === undefined);
	const other = await app.evaluate((_e, id) => global.__desktop.agentBrowser.run('snapshot', { report: true, chat: 'some-other-chat', tab: id, expectHost: '' }), tabId);
	check('a call from another chat cannot reach the tab, and learns nothing of it', other.ok === false && /not open/.test(other.error) && other.items === undefined && other.text === undefined);

	// ---- the sign-ins page: the setting is visible and changeable; Blocked is refused ----
	await page.evaluate(() => { location.hash = '#/signins'; location.reload(); });
	await page.getByTestId('signedin-access-changes-setting').waitFor({ timeout: 30000 });
	check('the sign-ins page shows both levels as Always allow', (await page.getByTestId('signedin-access-changes-setting').getAttribute('data-setting')) === 'allow' && (await page.getByTestId('signedin-access-reads-setting').getAttribute('data-setting')) === 'allow');
	await page.getByTestId('signedin-access-changes-setting').click();
	await page.getByTestId('signedin-access-changes-setting-blocked').click();
	await wait(async () => ((await detail()).groups.changes.setting) === 'blocked', 15000);
	check('choosing Blocked for acting there is saved by the store, and reading stays as it was', JSON.stringify(await levels()) === JSON.stringify({ reads: 'allow', changes: 'blocked' }));
	await page.getByTestId('signedin-access-reads-setting').click();
	await page.getByTestId('signedin-access-reads-setting-blocked').click();
	await wait(async () => ((await detail()).groups.reads.setting) === 'blocked', 15000);
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	before = handedCount();
	await ask([open()]);
	await wait(() => handedCount() > before, 30000);
	check('Blocked: refused with no card, and nothing of the browser reached the model', (await card.count()) === 0 && /blocked/i.test(handed[before]) && !REFUSED_BY_BROWSER.test(handed[before]));
	await settle();
	before = handedCount();
	await ask([{ name: 'browser_tabs', args: {} }]);
	await wait(() => handedCount() > before, 30000);
	check('Blocked: browser_tabs does not list the person pages and says why', /not listed/.test(handed[before]) && !/app-\d/.test(handed[before]));
	await settle();

	// ---- every width: the card and the setting row hold ----
	for (const width of WIDTHS) {
		await putGroups({ reads: 'ask', changes: 'ask' });
		await size(width);
		await page.evaluate(() => { location.hash = '#/'; location.reload(); });
		await page.waitForTimeout(4000);
		await ask([open()]);
		const shown = await waitCard();
		const geo = await page.evaluate(() => {
			const r = (id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
			const buttons = ['permission-allow-once', 'signedin-always', 'permission-deny'].map(r);
			const c = r('signedin-card');
			return { buttons: buttons.map((b) => b && { h: b.height, right: b.right, left: b.left }), card: c && { left: c.left, right: c.right }, vw: window.innerWidth };
		});
		await page.screenshot({ path: path.join(shots, `card-${width}.png`) });
		check(`${width}: the card is shown`, shown);
		check(`${width}: no horizontal overflow`, await noOverflow());
		check(`${width}: the card and all three buttons are inside the screen`, geo.card.right <= geo.vw + 1 && geo.buttons.every((b) => b && b.right <= geo.vw + 1 && b.left >= -1));
		if (width < 768) check(`${width}: tap targets are at least 44px tall`, geo.buttons.every((b) => b.h >= 43.5));
		check(`${width}: it still asks nothing more than one question`, (await page.getByTestId('signedin-line').count()) === 1);
		const left = handedCount();
		await page.getByTestId('permission-deny').click();
		await wait(() => handedCount() > left, 30000);
		check(`${width}: rejected, nothing of the browser reached the model`, !REFUSED_BY_BROWSER.test(handed[left]));
		await settle();

		await page.evaluate(() => { location.hash = '#/signins'; location.reload(); });
		await page.getByTestId('signedin-access-changes-setting').waitFor({ timeout: 30000 });
		const row = await page.evaluate(() => {
			const t = document.querySelector('[data-testid="signedin-access-changes-setting"]').getBoundingClientRect();
			return { h: t.height, right: t.right, left: t.left, vw: window.innerWidth, ok: document.documentElement.scrollWidth <= document.documentElement.clientWidth };
		});
		check(`${width}: the sign-ins setting is on screen with no overflow`, row.ok && row.right <= row.vw + 1 && row.left >= -1);
		if (width < 768) check(`${width}: the setting menu is a 44px tap target`, row.h >= 43.5);
		await page.screenshot({ path: path.join(shots, `signins-${width}.png`) });
	}
	console.log('        screenshots in', shots);
} finally {
	await session?.app.close().catch(() => {});
	await rig.stop();
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
