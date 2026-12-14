// Approve-all for the signed-in browser's "run code" (docs/plans/browser-approve-all.md). REAL Electron app, THROWAWAY store (:8261), page
// server (:8262), temp profile and data folder, mock keychain (helpers/launch.mjs). Only the model is canned (support/rig.mjs): it asks to run
// code in a tab of the signed-in browser. No real site and no network: the tabs are about:blank pages that REPORT a site (the test sets what
// the tab's getURL() says, in the Electron main process of this throwaway app), so the card names a site and the desktop binds the call to it.
// STATE, not wording: data-testid, data-setting, the store's own answer, and what the model was handed back.
// Built page first:  (cd ui/apps/chat && npm run build)   (the store address is rewritten in a copy: helpers/page.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inApp } from './helpers/window.mjs';
import { launch, mockServer, startRig, wait, WIDTHS } from './support/rig.mjs';

const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'signedin-code-shots-'));
fs.mkdirSync(shots, { recursive: true });
const SOURCE = 'signed_in_browser';
const CODE = 'browser_eval';
const SECRET_JS = 'document.title /* SECRETCODE-7f3a */';

const rig = await startRig({ storePort: 8261, uiPort: 8262, name: 'signedin-code' });
const token = (await (await fetch(`${rig.STORE}/api/ui-token`, { headers: { origin: rig.UI, 'sec-fetch-site': 'same-site' } })).json()).token;
const detail = () => rig.get(`/api/connectors/${SOURCE}/permissions`);
const put = (body) => fetch(`${rig.STORE}/api/connectors/${SOURCE}/permissions`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(body) });
const levels = async () => { const d = await detail(); return { reads: d.groups.reads.setting, changes: d.groups.changes.setting, code: d.tools.find((t) => t.name === CODE).setting }; };
const stored = async () => ((await rig.get('/api/connectors/permissions')).connectors || {})[SOURCE];
const reset = () => put({ groups: { reads: 'ask', changes: 'ask' }, tools: { [CODE]: 'ask' }, everything: false });
const everything = async () => (await detail()).everything === true;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let session;
try {
	session = await launch(rig);
	const { app, page, size, noOverflow } = session;
	const plan = [];
	const handed = [];
	await mockServer(page, {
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

	// two tabs of the signed-in browser that REPORT a site each (a.test and b.test); the page behind them stays about:blank
	const openTab = async (reports) => {
		const id = (await app.evaluate(() => global.__desktop.agentBrowser.run('open', { url: 'about:blank' }))).tab;
		await inApp(app, `
			const views = all.flatMap((x) => x.contentView.children.map((v) => v.webContents).filter(Boolean));
			const fresh = views.find((v) => v.getURL() === 'about:blank');
			if (!fresh) throw new Error('no fresh tab');
			const url = a[0];
			fresh.getURL = () => url;
		`, reports);
		return `app-${id}`;
	};
	const tabA = await openTab('https://a.test/inbox');
	const tabB = await openTab('https://b.test/inbox');
	const evalOn = (tab, js = SECRET_JS) => ({ name: CODE, args: { tab, js } });
	const readOn = (tab) => ({ name: 'browser_snapshot', args: { tab } });
	const clickOn = (tab) => ({ name: 'browser_click', args: { tab, ref: 1 } });

	const box = page.getByRole('textbox');
	const ask = async (calls) => {
		plan.push(...calls);
		await box.click();
		await box.fill('Do it.');
		if (await page.evaluate(() => window.innerWidth < 768)) await page.locator('button[type="submit"]').last().click();
		else await page.keyboard.press('Enter');
	};
	const card = page.getByTestId('signedin-card');
	const waitCard = () => card.first().waitFor({ timeout: 20000 }).then(() => true, () => false);
	const settle = (ms = 2500) => page.waitForTimeout(ms);
	const home = async () => { await page.evaluate(() => { location.hash = '#/'; location.reload(); }); await page.waitForTimeout(4000); };
	const menu = async () => { await page.getByRole('button', { name: 'More allow options' }).click(); await page.getByTestId('signedin-code-always').waitFor({ timeout: 10000 }); };
	const inside = (r, vw) => r && r.left >= -1 && r.right <= vw + 1;
	let before;

	await size(1440);
	await home();

	// ---- the level: it exists, starts at Needs approval, and is the store's ----
	check('running code starts at Needs approval in the store', same(await levels(), { reads: 'ask', changes: 'ask', code: 'ask' }));
	check('nothing is stored yet (a default is not a saved choice)', (await stored()) === undefined || Object.keys((await stored()).levels || {}).length === 0);
	await put({ groups: { changes: 'allow' } });
	check('Acting as you being Always allow does NOT cover running code', same(await levels(), { reads: 'ask', changes: 'allow', code: 'ask' }));
	await reset();

	// ---- the card: Allow once + the menu with two options + Reject ----
	before = handed.length;
	await ask([evalOn(tabA)]);
	check('Needs approval: running code pauses on the card', await waitCard());
	check('the card has Allow once, More allow options and Reject, and no loose Always allow button', (await page.getByTestId('permission-allow-once').count()) === 1 && (await page.getByRole('button', { name: 'More allow options' }).count()) === 1 && (await page.getByTestId('permission-deny').count()) === 1 && (await page.getByTestId('signedin-always').count()) === 0);
	check('the card says in one line why it asked', /separate permission from reading and acting/.test(await page.getByTestId('signedin-why').innerText()));
	check('the line names the site and says it can read and send anything', /a\.test/.test(await page.getByTestId('signedin-line').innerText()) && /read and send anything/.test(await page.getByTestId('signedin-line').innerText()));
	await menu();
	const chatText = await page.getByTestId('signedin-code-chat').innerText();
	const alwaysText = await page.getByTestId('signedin-code-always').innerText();
	check('the menu has three options, the switch first; the chat one names the site, the other says all sites', (await page.getByRole('menuitem').count()) === 3 && /everything in the signed-in browser/i.test(await page.getByRole('menuitem').first().innerText()) && /this chat/i.test(chatText) && /a\.test/.test(chatText) && /all sites/i.test(alwaysText));
	await page.screenshot({ path: path.join(shots, 'card-menu-1440.png') });

	// ---- always allow asks first; Cancel changes nothing ----
	await page.getByTestId('signedin-code-always').click();
	await page.getByTestId('signedin-code-confirm').waitFor({ timeout: 10000 });
	const confirmText = await page.getByTestId('signedin-code-confirm').innerText();
	check('the confirmation says what it lets the assistant do, in plain words', /run its own code on any site where you are signed in, without asking/.test(confirmText) && /messages, posts, purchases/.test(confirmText));
	await page.screenshot({ path: path.join(shots, 'confirm-1440.png') });
	await page.getByTestId('signedin-code-cancel').click();
	await page.getByTestId('signedin-code-confirm').waitFor({ state: 'detached', timeout: 10000 });
	check('Cancel: nothing saved, nothing ran, the card is still waiting', same(await levels(), { reads: 'ask', changes: 'ask', code: 'ask' }) && handed.length === before && (await page.getByTestId('permission-allow-once').count()) === 1);

	// ---- Allow for this chat: this site only, this chat only, saved nowhere ----
	await menu();
	await page.getByTestId('signedin-code-chat').click();
	await wait(() => handed.length > before, 30000);
	check('Allow for this chat: the call ran, and the result says it was for this chat', /^\[Signed-in browser, allowed for this chat: running code as you on a\.test/.test(handed[before]));
	check('nothing was saved: the grant lives in the page only', same(await levels(), { reads: 'ask', changes: 'ask', code: 'ask' }) && ((await stored()).levels?.[CODE] ?? 'ask') === 'ask');
	await settle();
	before = handed.length;
	await ask([evalOn(tabA)]);
	await wait(() => handed.length > before, 30000);
	check('the next code call on the SAME site runs with no card', (await card.count()) === 0 && /allowed for this chat/.test(handed[before]));
	await settle();
	before = handed.length;
	await ask([readOn(tabA)]);
	check('reading that site still asks: the grant is for running code only', await waitCard() && /Read a\.test/.test(await page.getByTestId('signedin-line').innerText()));
	await page.getByTestId('permission-deny').click();
	await wait(() => handed.length > before, 30000);
	await settle();
	before = handed.length;
	await ask([evalOn(tabB)]);
	check('code on a DIFFERENT site still asks', await waitCard() && /b\.test/.test(await page.getByTestId('signedin-line').innerText()));
	await page.getByTestId('permission-deny').click();
	await wait(() => handed.length > before, 30000);
	check('Reject: the model is told nothing ran', /rejected/i.test(handed[before]) && !/running code as you/.test(handed[before]));
	await settle();
	before = handed.length;
	await ask([clickOn(tabA)]);
	check('acting on the granted site still asks (the grant is for code and reading only)', await waitCard() && /Click and type on a\.test/.test(await page.getByTestId('signedin-line').innerText()));
	await page.getByTestId('permission-deny').click();
	await wait(() => handed.length > before, 30000);
	await settle();

	// ---- a new chat has no grant ----
	await home();
	before = handed.length;
	await ask([evalOn(tabA)]);
	check('a NEW chat asks again for the same site', await waitCard());
	await page.getByTestId('permission-deny').click();
	await wait(() => handed.length > before, 30000);
	await settle();

	// ---- always allow, confirmed ----
	await home();
	before = handed.length;
	await ask([evalOn(tabA)]);
	await waitCard();
	await menu();
	await page.getByTestId('signedin-code-always').click();
	await page.getByTestId('signedin-code-turn-on').click();
	await wait(() => handed.length > before, 30000);
	check('Turn on: the call ran and the result says it was saved', /^\[Signed-in browser, always allowed \(now saved\): running code as you on a\.test/.test(handed[before]));
	check('the store has the code level at Always allow, and only that', same(await levels(), { reads: 'ask', changes: 'ask', code: 'allow' }) && same((await stored()).levels, { [CODE]: 'allow' }) && Object.keys((await stored()).tools).length === 0);
	await settle();
	before = handed.length;
	await ask([evalOn(tabB)]);
	await wait(() => handed.length > before, 30000);
	check('code on ANY site now runs with no card, and says it was your setting', (await card.count()) === 0 && /always allowed in your settings/.test(handed[before]));
	await settle();
	before = handed.length;
	await ask([clickOn(tabA)]);
	check('clicking still asks: Always allow for code is not Always allow for acting', await waitCard());
	await page.getByTestId('permission-deny').click();
	await wait(() => handed.length > before, 30000);
	await settle();

	// ---- the log: which level was used, never the code ----
	const logs = fs.readdirSync(path.join(rig.tmp, 'logs')).filter((f) => f.startsWith('app-')).map((f) => fs.readFileSync(path.join(rig.tmp, 'logs', f), 'utf8')).join('\n');
	check('the run log records the chat grant, the saved level and the saved-level use', ['tool.signed_in_chat', 'tool.signed_in_chat_used', 'tool.signed_in_always', 'tool.signed_in_setting'].every((k) => logs.includes(`"${k}"`)));
	check('and never the code text', !logs.includes('SECRETCODE'));

	// ---- Assistant access: the third level, the same confirmation ----
	await page.evaluate(() => { location.hash = '#/signins'; location.reload(); });
	await page.getByTestId('signedin-access-code-setting').waitFor({ timeout: 30000 });
	const codeRow = () => page.getByTestId('signedin-access-code-setting').getAttribute('data-setting');
	check('Assistant access shows three levels, and code is Always allow (the store says so)', (await page.getByTestId('signedin-access-reads').count()) === 1 && (await page.getByTestId('signedin-access-changes').count()) === 1 && (await codeRow()) === 'allow');
	check('Acting as you does not read "Mixed" because code differs', (await page.getByTestId('signedin-access-changes-setting').getAttribute('data-setting')) === 'ask');
	await page.getByTestId('signedin-access-code-setting').click();
	await page.getByTestId('signedin-access-code-setting-ask').click();
	await wait(async () => (await levels()).code === 'ask', 15000);
	check('choosing Needs approval saves at once, with no question', (await page.getByTestId('signedin-code-confirm').count()) === 0 && (await codeRow()) === 'ask');
	await page.getByTestId('signedin-access-code-setting').click();
	await page.getByTestId('signedin-access-code-setting-allow').click();
	await page.getByTestId('signedin-code-confirm').waitFor({ timeout: 10000 });
	check('choosing Always allow asks first, and nothing is saved yet', (await levels()).code === 'ask');
	await page.getByTestId('signedin-code-cancel').click();
	await page.getByTestId('signedin-code-confirm').waitFor({ state: 'detached', timeout: 10000 });
	await settle(1000);
	check('Cancel: the store and the row still say Needs approval', (await levels()).code === 'ask' && (await codeRow()) === 'ask');
	await page.getByTestId('signedin-access-code-setting').click();
	await page.getByTestId('signedin-access-code-setting-allow').click();
	await page.getByTestId('signedin-code-turn-on').click();
	await wait(async () => (await levels()).code === 'allow', 15000);
	check('Turn on: the store has Always allow, and the row shows it', same(await levels(), { reads: 'ask', changes: 'ask', code: 'allow' }) && (await codeRow()) === 'allow');
	await page.screenshot({ path: path.join(shots, 'access-1440.png') });

	// ---- Blocked refuses with no card, and Blocked on acting blocks code ----
	await page.getByTestId('signedin-access-code-setting').click();
	await page.getByTestId('signedin-access-code-setting-blocked').click();
	await wait(async () => (await levels()).code === 'blocked', 15000);
	await home();
	before = handed.length;
	await ask([evalOn(tabA)]);
	await wait(() => handed.length > before, 30000);
	check('Blocked: refused with no card, and the code never ran', (await card.count()) === 0 && /blocked/i.test(handed[before]) && !/running code as you/.test(handed[before]));
	await settle();
	await put({ tools: { [CODE]: 'allow' }, groups: { changes: 'blocked' } });
	check('Always allow for code under Blocked acting reads as Blocked', (await levels()).code === 'blocked');
	await put({ groups: { changes: 'ask', reads: 'blocked' }, tools: { [CODE]: 'allow' } });
	check('and Blocked READING blocks running code too', (await levels()).code === 'blocked');
	await home();
	before = handed.length;
	await ask([evalOn(tabA)]);
	await wait(() => handed.length > before, 30000);
	check('so it is refused with no card, and the code never ran', (await card.count()) === 0 && /blocked/i.test(handed[before]) && !/running code as you/.test(handed[before]));
	await settle();
	await put({ groups: { changes: 'blocked', reads: 'ask' } });
	await home();
	before = handed.length;
	await ask([evalOn(tabA)]);
	await wait(() => handed.length > before, 30000);
	check('so it is refused too', (await card.count()) === 0 && /blocked/i.test(handed[before]));
	await settle();

	// ---- the one switch: Always allow everything in the signed-in browser ----
	await reset();
	await home();
	check('the switch starts off in the store', !(await everything()));
	before = handed.length;
	await ask([evalOn(tabA)]);
	await waitCard();
	await menu();
	await page.getByTestId('signedin-everything').click();
	await wait(() => handed.length > before, 30000);
	check('the card entry turned it on: the call ran and the store says so', (await card.count()) === 0 && (await everything()) && /always allowed \(now saved\): running code as you/.test(handed[before]));
	check('reading, acting and code are all Always allow in the store', same(await levels(), { reads: 'allow', changes: 'allow', code: 'allow' }));
	await settle();
	for (const [what, call] of [['reading', readOn(tabB)], ['clicking', clickOn(tabB)], ['code', evalOn(tabB)]]) {
		before = handed.length;
		await ask([call]);
		await wait(() => handed.length > before, 30000);
		check(`switch on: ${what} on another site runs with no card`, (await card.count()) === 0 && /always allowed in your settings/.test(handed[before]));
		await settle();
	}
	await home(); // a new chat keeps it
	before = handed.length;
	await ask([evalOn(tabA)]);
	await wait(() => handed.length > before, 30000);
	check('a NEW chat still runs code with no card', (await card.count()) === 0 && /always allowed in your settings/.test(handed[before]));
	await settle();
	await put({ groups: { changes: 'blocked' } });
	await home();
	before = handed.length;
	await ask([clickOn(tabA)]);
	await wait(() => handed.length > before, 30000);
	check('Blocked still wins over the switch: refused with no card', (await card.count()) === 0 && /blocked/i.test(handed[before]) && !/acting as you/.test(handed[before]));
	await settle();
	await put({ groups: { changes: 'ask' }, tools: { [CODE]: 'blocked' }, everything: true });
	check('with the switch on, a Blocked running-code level stays Blocked in the store', (await levels()).code === 'blocked' && (await everything()));
	await home();
	before = handed.length;
	await ask([evalOn(tabA)]);
	await wait(() => handed.length > before, 30000);
	check('so running code is refused with no card, and the code never ran', (await card.count()) === 0 && /blocked/i.test(handed[before]) && !/running code as you/.test(handed[before]));
	await settle();
	await reset();
	await page.evaluate(() => { location.hash = '#/signins'; location.reload(); });
	await page.getByTestId('signedin-access-everything-switch').waitFor({ timeout: 30000 });
	const sw = () => page.getByTestId('signedin-access-everything-switch').getAttribute('data-state');
	check('Signed-in sites has the switch, off, with one honest line', (await sw()) === 'unchecked' && /read and send anything you can/.test(await page.getByTestId('signedin-access-everything-line').innerText()));
	await page.getByTestId('signedin-access-everything-switch').click();
	await wait(everything, 15000);
	check('turning it on saves it, with no question, and the three rows follow', (await sw()) === 'checked' && (await page.getByTestId('signedin-code-confirm').count()) === 0 && same(await levels(), { reads: 'allow', changes: 'allow', code: 'allow' }));
	await page.getByTestId('signedin-access-everything-switch').click();
	await wait(async () => !(await everything()), 15000);
	check('turning it off puts it back: everything asks again', (await sw()) === 'unchecked' && same(await levels(), { reads: 'ask', changes: 'ask', code: 'ask' }) );
	await reset();

	// ---- every width: the card, its menu, the confirmation and the Assistant access rows hold ----
	for (const width of WIDTHS) {
		await reset();
		await size(width);
		await home();
		await ask([evalOn(tabA)]);
		const shown = await waitCard();
		check(`${width}: the card is shown`, shown);
		await menu();
		await page.waitForTimeout(500); // the menu opens with a small zoom: measure after it
		const geo = await page.evaluate(() => {
			const r = (sel) => { const e = document.querySelector(sel); const b = e?.getBoundingClientRect(); return b && { h: b.height, left: b.left, right: b.right }; };
			return { once: r('[data-testid="permission-allow-once"]'), trigger: r('[data-testid="signedin-code-menu"]'), deny: r('[data-testid="permission-deny"]'), chat: r('[data-testid="signedin-code-chat"]'), always: r('[data-testid="signedin-code-always"]'), every: r('[data-testid="signedin-everything"]'), card: r('[data-testid="signedin-card"]'), vw: window.innerWidth };
		});
		await page.screenshot({ path: path.join(shots, `card-menu-${width}.png`) });
		check(`${width}: no horizontal overflow`, await noOverflow());
		check(`${width}: the card, its buttons and both menu items are inside the screen`, [geo.card, geo.once, geo.trigger, geo.deny, geo.chat, geo.always, geo.every].every((b) => inside(b, geo.vw)));
		if (width < 768) check(`${width}: every tap target is at least 44px tall`, [geo.once, geo.trigger, geo.deny, geo.chat, geo.always, geo.every].every((b) => b && b.h >= 43.5));
		await page.getByTestId('signedin-code-always').click();
		await page.getByTestId('signedin-code-confirm').waitFor({ timeout: 10000 });
		await page.waitForTimeout(500);
		const dlg = await page.evaluate(() => {
			const b = (id) => { const x = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect(); return x && { h: x.height, left: x.left, right: x.right, top: x.top, bottom: x.bottom }; };
			return { box: b('signedin-code-confirm'), cancel: b('signedin-code-cancel'), on: b('signedin-code-turn-on'), vw: window.innerWidth, vh: window.innerHeight };
		});
		await page.screenshot({ path: path.join(shots, `confirm-${width}.png`) });
		check(`${width}: the confirmation and both its buttons are inside the screen`, [dlg.box, dlg.cancel, dlg.on].every((b) => inside(b, dlg.vw)) && dlg.box.top >= -1 && dlg.box.bottom <= dlg.vh + 1);
		if (width < 768) check(`${width}: its buttons are at least 44px tall`, dlg.cancel.h >= 43.5 && dlg.on.h >= 43.5);
		await page.getByTestId('signedin-code-cancel').click();
		const left = handed.length;
		await page.getByTestId('permission-deny').click();
		await wait(() => handed.length > left, 30000);
		check(`${width}: rejected, nothing ran, nothing saved`, /rejected/i.test(handed[left]) && (await levels()).code === 'ask');
		await settle();

		await page.evaluate(() => { location.hash = '#/signins'; location.reload(); });
		await page.getByTestId('signedin-access-code-setting').waitFor({ timeout: 30000 });
		const rows = await page.evaluate(() => {
			const r = (g) => { const b = document.querySelector(`[data-testid="signedin-access-${g}-setting"]`)?.getBoundingClientRect(); return b && { h: b.height, left: b.left, right: b.right }; };
			return { rows: ['reads', 'changes', 'code'].map(r), vw: window.innerWidth };
		});
		const swGeo = await page.evaluate(() => { const b = document.querySelector('[data-testid="signedin-access-everything-switch"]')?.getBoundingClientRect(); return b && { h: b.height, left: b.left, right: b.right, vw: window.innerWidth }; });
		check(`${width}: the switch is on screen and inside the width`, !!swGeo && inside(swGeo, swGeo.vw));
		if (width < 768) check(`${width}: the switch row is a tap target of at least 44px`, !!swGeo && (await page.evaluate(() => document.querySelector('[data-testid="signedin-access-everything"]')?.getBoundingClientRect().height ?? 0)) >= 43.5);
		check(`${width}: the three Assistant access rows are on screen with no overflow`, rows.rows.every((b) => inside(b, rows.vw)) && (await noOverflow()));
		if (width < 768) check(`${width}: the three setting menus are 44px tap targets`, rows.rows.every((b) => b.h >= 43.5));
		await page.screenshot({ path: path.join(shots, `access-${width}.png`) });
	}
	console.log('        screenshots in', shots);
} finally {
	await session?.app.close().catch(() => {});
	await rig.stop().catch(() => {}); // the shared helper can meet a store still writing its folder
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
