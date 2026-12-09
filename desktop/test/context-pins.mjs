// C-205: the Pins row of the Context tab folds open in place, in the REAL Electron app on a THROWAWAY stack (helpers/stack-scripted.mjs: its own store, data
// folder, ports and a fake loaded model; never :8123 / :8124 / ~/.margin). Build the page first (cd ui/apps/chat && npm run build).
// At 1440, 1024, 768 and 390: the Pins row is a disclosure (aria-expanded false); one press opens a list of the chat's active pins (the store's own ids, in its
// order, "N of 30"), each with its words and where it came from in words plus a filled (hand) or outlined (auto) pin; Edit changes the words IN the panel (Esc
// cancels, a refused edit shows the store's own words and changes nothing, a good one is written and marked edited); Remove takes a pin out at once and shows
// Undo, which puts it back; a second Remove left alone is gone and the count follows. "Open all pins" goes to the Memory page. STATE, not page text: data-*
// attributes and the store's answer. No horizontal overflow, 44px targets on touch widths, no console errors.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const get = async (p) => (await fetch(STORE + p)).json();
const jpost = (p, body, headers = {}) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const tokenHeader = async () => ({ 'x-margin-ui': (await (await fetch(STORE + '/api/ui-token', { headers: { Origin: UI, 'Sec-Fetch-Site': 'same-origin' } })).json()).token });

const CHAT = crypto.randomUUID();
const folder = path.join(DATA, 'chats', CHAT);
const line = (o) => JSON.stringify(o) + '\n';
const meta = (next) => line({ rec: 'meta', v: 1, migrated: true, count: 0, skipped: 0, next });
const pin = (id, o) => line({ rec: 'pin', id, t: 1765290120000, status: 'active', kind: 'hand', origin: 'hand', from: 'you', tool: null, quote: null, ref: null, key: null, supersedes: null, supersededBy: null, edited: false, legacy: false, ...o });
const P1 = 'Error code E-4471 from the migration, a line long enough that two lines of a narrow panel are not enough to hold all of it, so it clamps.';
const P2 = 'Always show the SQL';
const P3 = 'The launch date is 3 March.';
const P4 = 'Seen on a page: the vendor ships on Fridays';

/** the chat's pins as a session left them (a hand pin from a tool result, an automatic one from a web page), then two made through the store's own route */
async function seedPins() {
	fs.rmSync(path.join(folder, 'pins.jsonl'), { force: true });
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(path.join(folder, 'pins.jsonl'), meta(10) + pin('p1', { from: 'tool', tool: 'sandbox_run', text: P1 }) + pin('p2', { t: 1765290240000, kind: 'auto', origin: 'auto-rule', text: P2 }) + pin('p4', { t: 1765290300000, kind: 'auto', origin: 'auto-rule', from: 'web', text: P4 }));
	await jpost('/api/pins/add', { conv: CHAT, pin: { text: P3 } }, await tokenHeader());
}

const root = { id: crypto.randomUUID(), convId: CHAT, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 5000 };
const user = { id: crypto.randomUUID(), convId: CHAT, role: 'user', type: 'text', content: 'Explain how tides work. '.repeat(10), extra: [], parent: root.id, children: [], timestamp: Date.now() - 4000 };
const answer = { id: crypto.randomUUID(), convId: CHAT, role: 'assistant', type: 'text', content: 'Tides come from the pull of the moon. '.repeat(10), extra: [], parent: user.id, children: [], model: 'scripted', timings: { prompt_n: 900, cache_n: 0, predicted_n: 200, predicted_ms: 1000, prompt_ms: 100 }, timestamp: Date.now() - 3000 };
root.children = [user.id];
user.children = [answer.id];
await jpost('/api/conversations/put', { docs: [{ id: CHAT, name: 'zz-context-pins-test', lastModified: Date.now(), currNode: answer.id }] });
await jpost('/api/messages/put', { docs: [root, user, answer] });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const consoleErrors = [];
const failed = [];
try {
	const page = await app.firstWindow();
	page.on('pageerror', (e) => consoleErrors.push(String(e)));
	page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
	page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.route('**/tokenize', async (route) => {
		const body = JSON.parse(route.request().postData() || '{}');
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tokens: Array.from({ length: Math.ceil(String(body.content ?? '').length / 4) }, (_, i) => i) }) });
	});
	await page.route('**/apply-template', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prompt: 'x'.repeat(400) }) }));

	const view = () => get(`/api/pins?conv=${CHAT}`);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const heights = (sel) => page.$$eval(sel, (els) => els.map((e) => e.getBoundingClientRect().height));
	const ids = () => page.getByTestId('context-pin').evaluateAll((e) => e.map((x) => x.dataset.pin));
	const toggle = page.locator('[data-testid=context-row-pinned], [data-testid=context-pins]');
	const wait = async (fn, ms = 15000) => { for (let t = 0; t < ms; t += 250) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		const at = `@${width}`;
		const touch = width <= 768;
		await seedPins();
		const store = await view();
		await setViewport(app, page, width, height, 600);
		await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/chat/${CHAT}`);
		await page.waitForSelector('[aria-label="Context usage"]', { timeout: 30000 });
		await page.waitForTimeout(1500);
		await page.locator('[aria-label="Context usage"]:visible').first().click();
		await page.waitForSelector('[data-testid="context-rows"]', { timeout: 30000 });
		await toggle.first().waitFor({ timeout: 30000 });

		check(`1${at}: ONE Pins row, folded: aria-expanded false, no list, "${store.counts.active} of ${store.counts.max}" from the store`, (await toggle.count()) === 1 && (await toggle.first().getAttribute('aria-expanded')) === 'false' && (await page.getByTestId('context-pins-list').count()) === 0 && (await toggle.first().innerText()).includes(`${store.counts.active} of ${store.counts.max}`));
		await toggle.first().click();
		await page.getByTestId('context-pins-list').waitFor({ timeout: 10000 });
		check(`2${at}: pressing it opens the list in place (aria-expanded true), the same pins in the store's order (${store.pins.length})`, (await toggle.first().getAttribute('aria-expanded')) === 'true' && (await ids()).join() === store.pins.map((p) => p.id).join() && store.pins.length === 4);
		const kinds = await page.getByTestId('context-pin').evaluateAll((e) => e.map((x) => x.dataset.kind));
		const shapes = await page.getByTestId('context-pin').evaluateAll((e) => e.map((x) => x.querySelector('svg')?.innerHTML ?? ''));
		const label = (id) => page.locator(`[data-pin=${id}] [data-testid=context-pin-label]`).innerText();
		check(`3${at}: each says where it came from in words (${(await label('p1'))} / ${(await label('p2'))} / ${(await label('p4'))})`, (await label('p1')) === 'You pinned' && (await label('p2')) === 'Noted from what you said' && (await label('p4')) === 'Seen on a web page');
		check(`3b${at}: a hand pin and an automatic pin differ in SHAPE (filled vs outline), not only words`, kinds[0] === 'hand' && kinds[1] === 'auto' && shapes[0] !== shapes[1]);
		const clamp = await page.locator('[data-pin=p1] [data-testid=context-pin-text]').evaluate((e) => ({ lines: getComputedStyle(e).webkitLineClamp, title: e.getAttribute('title') }));
		check(`3c${at}: long words clamp to two lines and the full text is in the title`, clamp.lines === '2' && clamp.title === P1);
		check(`4${at}: no horizontal overflow, and the list stays inside its scroll box (max height)`, (await noOverflow()) && (await page.getByTestId('context-pins-scroll').evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && getComputedStyle(e).overflowY === 'auto')));
		if (touch) check(`4b${at}: every button and the row are at least 44px tall (${(await heights('[data-testid=context-pin-edit], [data-testid=context-pin-remove], [data-testid=context-pins-open-all]')).map(Math.round).join(',')})`, (await heights('[data-testid=context-pin-edit], [data-testid=context-pin-remove], [data-testid=context-pins-open-all]')).every((h) => h >= 43.5) && (await heights('[data-testid=context-row-pinned], [data-testid=context-pins]')).every((h) => h >= 43.5));

		// ---- edit in place: refused, then cancelled with Esc, then saved
		await page.locator('[data-pin=p1] [data-testid=context-pin-edit]').click();
		const input = page.getByTestId('context-pin-input');
		await input.waitFor({ timeout: 10000 });
		check(`5${at}: Edit opens an editor IN the panel with the pin's words (no navigation)`, (await input.inputValue()) === P1 && (await page.evaluate(() => location.hash)).includes(`/chat/${CHAT}`));
		await input.fill(P2);
		await page.getByTestId('context-pin-save').click();
		await page.getByTestId('context-pins-message').waitFor({ timeout: 15000 });
		check(`5b${at}: another pin's words are refused in the store's own words and nothing changed`, (await page.getByTestId('context-pins-message').innerText()).includes('already says that') && (await view()).pins.some((p) => p.text === P1));
		if (touch) check(`5c${at}: Save and Cancel are at least 44px tall`, (await heights('[data-testid=context-pin-save], [data-testid=context-pin-cancel]')).every((h) => h >= 43.5));
		await input.fill('changed my mind');
		await input.press('Escape');
		check(`5d${at}: Esc cancels the edit, the pin keeps its words`, (await page.getByTestId('context-pin-input').count()) === 0 && (await view()).pins.some((p) => p.text === P1) && (await page.getByTestId('context-pins-list').count()) === 1);
		await page.locator('[data-pin=p1] [data-testid=context-pin-edit]').click();
		await page.getByTestId('context-pin-input').fill('Error code E-4471, shortened');
		await page.getByTestId('context-pin-save').click();
		check(`5e${at}: Save writes it to the store and marks it edited`, await wait(async () => (await view()).pins.find((p) => p.id === 'p1')?.text === 'Error code E-4471, shortened'));
		check(`5f${at}: the row says edited, the editor is closed`, await wait(async () => (await label('p1')).includes('edited')) && (await page.getByTestId('context-pin-input').count()) === 0);

		// ---- remove + undo, then remove for good
		await page.locator('[data-pin=p2] [data-testid=context-pin-remove]').click();
		await page.getByTestId('context-pins-undo').waitFor({ timeout: 10000 });
		check(`6${at}: Remove takes it out at once, shows Undo, and the count drops to ${store.counts.active - 1}`, !(await ids()).includes('p2') && !(await view()).pins.some((p) => p.id === 'p2') && (await page.getByTestId('context-pins-count').innerText()).includes(`${store.counts.active - 1} of`));
		if (touch) check(`6b${at}: Undo is at least 44px tall`, (await heights('[data-testid=context-pins-undo]')).every((h) => h >= 43.5));
		await page.getByTestId('context-pins-undo').click();
		check(`6c${at}: Undo puts it back (store and list), the offer goes, the count is ${store.counts.active} again`, await wait(async () => (await view()).pins.some((p) => p.id === 'p2') && (await ids()).includes('p2') && (await page.getByTestId('context-pins-undo').count()) === 0 && (await page.getByTestId('context-pins-count').innerText()).includes(`${store.counts.active} of`)));
		await page.locator('[data-pin=p4] [data-testid=context-pin-remove]').click();
		await page.getByTestId('context-pins-undo').waitFor({ timeout: 10000 });
		await page.waitForTimeout(10600);
		check(`7${at}: left alone, the Undo offer ends after about 10 seconds and the pin stays removed`, (await page.getByTestId('context-pins-undo').count()) === 0 && !(await view()).pins.some((p) => p.id === 'p4'));
		check(`7b${at}: the count follows (${store.counts.active - 1} of ${store.counts.max}) in the row too`, (await toggle.first().innerText()).includes(`${store.counts.active - 1} of ${store.counts.max}`));

		// ---- keyboard: Enter folds it shut, the list goes
		await toggle.first().focus();
		await page.keyboard.press('Enter');
		check(`8${at}: Enter on the row folds it shut (aria-expanded false, list gone)`, (await toggle.first().getAttribute('aria-expanded')) === 'false' && (await page.getByTestId('context-pins-list').count()) === 0);
		await page.keyboard.press('Space');
		check(`8b${at}: Space opens it again`, (await toggle.first().getAttribute('aria-expanded')) === 'true' && (await page.getByTestId('context-pins-list').count()) === 1);

		// ---- Open all pins goes to the Memory page; at 1440 the empty state too
		await page.getByTestId('context-pins-open-all').click();
		await page.getByTestId('memory-pins').waitFor({ timeout: 30000 });
		check(`9${at}: "Open all pins" opens this chat's Memory page on its pins`, (await page.evaluate(() => location.hash)).includes(`/memory/chat/${CHAT}`) && (await page.getByTestId('memory-pin-row').count()) === (await view()).counts.active);
	}

	// ---- the empty state: nothing pinned
	await seedPins();
	for (const p of (await view()).pins) await jpost('/api/pins/remove', { conv: CHAT, id: p.id }, await tokenHeader());
	await setViewport(app, page, 1440, 900, 600);
	await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/chat/${CHAT}`);
	await page.waitForSelector('[aria-label="Context usage"]', { timeout: 30000 });
	await page.waitForTimeout(1500);
	await page.locator('[aria-label="Context usage"]:visible').first().click();
	await toggle.first().waitFor({ timeout: 30000 });
	await toggle.first().click();
	check('10: with no pins the list says how to make one', (await page.getByTestId('context-pins-empty').innerText()).trim() === 'No pins yet. Select words in a message and press Pin.');
	if (failed.length) console.log([...new Set(failed)]);
	// a failed load is named by its request: /slots and /api/sandbox are the throwaway stack's (no real model, no sandbox); the one PATCH /api/pins 400 is the refused edit of 5b
	const unexpected = [...new Set(failed)].filter((f) => !['400 GET /slots', '404 GET /api/sandbox', '400 PATCH /api/pins'].includes(f));
	check(`11: no page errors, no console errors, no failed request but the three the stack makes (${consoleErrors.length} errors, ${unexpected.join(' ') || 'none'})`, consoleErrors.length === 0 && unexpected.length === 0);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	await jpost('/api/messages/delete-where', { field: 'convId', op: 'eq', value: CHAT });
	await jpost('/api/conversations/delete', { ids: [CHAT] });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
