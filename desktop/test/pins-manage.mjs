// Pins P5 (docs/plans/pins.md section 8), in the REAL Electron app on a THROWAWAY stack (helpers/stack-scripted.mjs: its own store, data folder, ports and
// a fake loaded model; never :8123 / :8124 / ~/.margin). Build the page first (cd ui/apps/chat && npm run build).
// Manage a chat's pins from the Memory page, at 1440 and 390: the chat's page lists the pins FIRST ("Pins (3 of 30)", one row each, the count the store
// gives), a hand pin is a filled pin and an automatic one an outlined pin and each row says who made it in words, one row opens the older pins; a row opens
// the pin's own page (its words, the exact words it came from, Edit, Remove); Edit opens the editor (Save is off until the words change; the words of
// another pin are refused in the store's own words and nothing changes; a good edit is written and marked edited); Remove takes the pin out of the list and
// offers Undo on the same page, which puts it back; the older pins page lists what the cap moved out and its row opens a page that can Put it back.
// Also: the Context tab's Pins row says "N of 30" from the store, folds open in place (C-205, context-pins.mjs), and "Open all pins" opens this chat's Memory page.
// STATE, not page text: every check reads data-testid / data-* and the store's answer or file. No horizontal overflow, 44px targets at 390,
// nothing expands in place. Seeded through the store's routes and, for what no route makes (an automatic pin, an older pin), the store's own pins files.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const get = async (p) => (await fetch(STORE + p)).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const jpost = (p, body, headers = {}) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const tokenHeader = async () => ({ 'x-margin-ui': (await (await fetch(STORE + '/api/ui-token', { headers: { Origin: UI, 'Sec-Fetch-Site': 'same-origin' } })).json()).token });

const CHAT = crypto.randomUUID();
const folder = path.join(DATA, 'chats', CHAT);
const line = (o) => JSON.stringify(o) + '\n';
const meta = (next) => line({ rec: 'meta', v: 1, migrated: true, count: 0, skipped: 0, next });
const pin = (id, o) => line({ rec: 'pin', id, t: 1, status: 'active', kind: 'hand', origin: 'hand', from: 'you', tool: null, quote: null, ref: null, key: null, supersedes: null, supersededBy: null, edited: false, legacy: false, ...o });
const P1 = 'Error code E-4471 from the migration';
const P2 = 'Always show the SQL';
const P3 = 'The launch date is 3 March.';
const P9 = 'The staging server is on the second floor';
const QUOTE = 'migration 0004 failed: E-4471 in step link';

/** The chat's pins as a person's earlier session left them: two in the file, one older, then one made through the store's own route (as /pin does). */
async function seedPins() {
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(path.join(folder, 'pins.jsonl'), meta(10) + pin('p1', { t: 1765290120000, from: 'tool', tool: 'sandbox_run', text: P1, quote: QUOTE, ref: { msg: user.id } }) + pin('p2', { t: 1765290240000, kind: 'auto', origin: 'auto-rule', text: P2 }));
	fs.writeFileSync(path.join(folder, 'pins.older.jsonl'), meta(10) + pin('p9', { t: 1765290000000, status: 'older', kind: 'auto', origin: 'auto-rule', text: P9 }));
	const added = await jpost('/api/pins/add', { conv: CHAT, pin: { text: P3 } }, await tokenHeader());
	return (await added.json()).pin.id;
}

const root = { id: crypto.randomUUID(), convId: CHAT, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 5000 };
const user = { id: crypto.randomUUID(), convId: CHAT, role: 'user', type: 'text', content: 'Explain how tides work. '.repeat(10), extra: [], parent: root.id, children: [], timestamp: Date.now() - 4000 };
const answer = { id: crypto.randomUUID(), convId: CHAT, role: 'assistant', type: 'text', content: 'Tides come from the pull of the moon. '.repeat(10), extra: [], parent: user.id, children: [], model: 'scripted', timings: { prompt_n: 900, cache_n: 0, predicted_n: 200, predicted_ms: 1000, prompt_ms: 100 }, timestamp: Date.now() - 3000 };
root.children = [user.id];
user.children = [answer.id];
await jpost('/api/conversations/put', { docs: [{ id: CHAT, name: 'Orders system', lastModified: Date.now(), currNode: answer.id }] });
await jpost('/api/messages/put', { docs: [root, user, answer] });
let P3ID = await seedPins();

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.route('**/tokenize', async (route) => {
		const body = JSON.parse(route.request().postData() || '{}');
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tokens: Array.from({ length: Math.ceil(String(body.content ?? '').length / 4) }, (_, i) => i) }) });
	});
	await page.route('**/apply-template', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prompt: 'x'.repeat(400) }) }));

	const hash = () => page.evaluate(() => location.hash);
	const go = (h) => page.evaluate((x) => { location.hash = x; location.reload(); }, h);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const tall = (locator) => locator.first().evaluate((e) => e.getBoundingClientRect().height >= 43.5);
	const view = async () => get(`/api/pins?conv=${CHAT}`);
	const texts = async () => (await view()).pins.map((p) => p.text);
	const onChat = async () => { await go(`#/memory/chat/${CHAT}`); await page.getByTestId('memory-pin-row').first().waitFor({ timeout: 30000 }); };

	for (const width of [1440, 390]) {
		await setViewport(app, page, width, 900, 500);
		const at = `@${width}`;
		if (width !== 1440) P3ID = await (async () => { fs.rmSync(path.join(folder, 'pins.jsonl')); return seedPins(); })();

		// ---- the chat's page: pins first ------------------------------------------------------------------------------------------------
		await onChat();
		const now = await view();
		const rowIds = await page.getByTestId('memory-pin-row').evaluateAll((e) => e.map((x) => x.dataset.pin));
		check(`1${at}: the Pins section lists exactly the store's active pins, in the store's order`, rowIds.join() === now.pins.map((p) => p.id).join() && rowIds.length === 3 && now.counts.active === 3);
		check(`1b${at}: the heading says the count the store gives ("3 of 30")`, (await page.getByTestId('memory-pins').locator('h2').innerText()).includes('3 of 30'));
		check(`1c${at}: Pins come before what is remembered`, await page.evaluate(() => { const a = document.querySelector('[data-testid=memory-pins]'); const b = document.querySelector('[data-testid=memory-remembered]'); return Boolean(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); }));
		const row = (id) => page.locator(`[data-testid=memory-pin-row][data-pin=${id}]`);
		const t1 = await row('p1').innerText();
		const t2 = await row('p2').innerText();
		check(`1d${at}: a row says who pinned it and where from, in words (a hand pin from a tool result; an automatic pin)`, t1.includes('You pinned') && t1.includes('from a tool result (sandbox_run)') && t2.includes('Pinned as we went') && !/\bp[0-9]+\b/.test(t1));
		check(`1e${at}: a hand pin and an automatic pin have a different shape (filled and outlined), not only different words`, (await row('p1').getAttribute('data-kind')) === 'hand' && (await row('p2').getAttribute('data-kind')) === 'auto' && (await row('p1').locator('svg').first().innerHTML()) !== (await row('p2').locator('svg').first().innerHTML()));
		check(`1f${at}: one row for the older pins, with their number`, (await page.getByTestId('memory-older-pins-row').innerText()).includes('Older pins (1)') && now.counts.older === 1);
		check(`1g${at}: nothing expands in place, and there is no horizontal overflow`, (await page.locator('[data-testid=memory-chat] [aria-expanded]').count()) === 0 && (await page.getByTestId('memory-chat').locator('details').count()) === 0 && (await noOverflow()));
		if (width === 390) check(`1h${at}: a pin row and the older row are at least 44px tall`, (await tall(page.getByTestId('memory-pin-row').locator('[data-testid=row-open]'))) && (await tall(page.getByTestId('memory-older-pins-row').locator('[data-testid=row-open]'))));
		check(`1i${at}: the right nav is there`, navOk(await navKind(page), width));

		// ---- one pin ---------------------------------------------------------------------------------------------------------------------
		await row('p1').locator('[data-testid=row-open]').click();
		await page.getByTestId('memory-pin-text').waitFor({ timeout: 20000 });
		check(`2${at}: a row opened the pin's own page with its words and the exact words it came from`, (await hash()).includes(`/memory/chat/${CHAT}/pin/p1`) && (await page.getByTestId('memory-pin-text').innerText()).trim() === P1 && (await page.getByTestId('memory-pin-quote').innerText()).trim() === QUOTE);
		check(`2b${at}: Edit and Remove are there, and no horizontal overflow`, (await page.getByTestId('memory-pin-edit').count()) === 1 && (await page.getByTestId('memory-pin-remove').count()) === 1 && (await noOverflow()));
		if (width === 390) check(`2c${at}: Edit and Remove are at least 44px tall`, (await tall(page.getByTestId('memory-pin-edit'))) && (await tall(page.getByTestId('memory-pin-remove'))));

		if (width === 390) check(`2d${at}: Go to message is at least 44px tall`, await tall(page.getByTestId('memory-pin-goto')));
		await page.getByTestId('memory-pin-goto').click();
		await page.locator(`[data-message-id="${user.id}"]`).waitFor({ timeout: 30000 });
		check(`2e${at}: Go to message opened the chat at the message the pin came from`, (await hash()).includes(`/chat/${CHAT}`) && (await page.locator(`[data-message-id="${user.id}"]`).count()) === 1);
		await go(`#/memory/chat/${CHAT}/pin/p1`);
		await page.getByTestId('memory-pin-edit').waitFor({ timeout: 30000 });

		// ---- edit ------------------------------------------------------------------------------------------------------------------------
		await page.getByTestId('memory-pin-edit').click();
		await page.getByTestId('memory-pin-input').waitFor({ timeout: 20000 });
		check(`3${at}: Edit opened the editor with the pin's words, and Save is off until something changes`, (await hash()).endsWith(`/pin/p1/edit`) && (await page.getByTestId('memory-pin-input').inputValue()) === P1 && (await page.getByTestId('memory-pin-save').isDisabled()));
		if (width === 390) check(`3b${at}: Save and Cancel are at least 44px tall`, (await tall(page.getByTestId('memory-pin-save'))) && (await tall(page.getByTestId('memory-pin-cancel'))));
		await page.getByTestId('memory-pin-input').fill(P2);
		await page.getByTestId('memory-pin-save').click();
		await page.getByTestId('memory-pin-message').waitFor({ timeout: 20000 });
		check(`3c${at}: the words of another pin are refused in the store's words, and nothing changed`, (await page.getByTestId('memory-pin-message').innerText()).includes('already says that') && (await texts()).includes(P1) && (await hash()).endsWith('/edit'));
		const EDITED = 'Error code E-4471 from migration 0004, fixed';
		await page.getByTestId('memory-pin-input').fill(EDITED);
		check(`3d${at}: a changed text says it is not saved yet and Save turns on`, (await page.getByTestId('memory-pin-count').innerText()).includes('not saved yet') && (await page.getByTestId('memory-pin-save').isEnabled()));
		await page.getByTestId('memory-pin-save').click();
		await page.getByTestId('memory-pin-text').waitFor({ timeout: 20000 });
		const after = (await view()).pins.find((p) => p.id === 'p1');
		const onDisk = fs.readFileSync(path.join(folder, 'pins.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((r) => r.id === 'p1');
		check(`3e${at}: Save wrote the new words (store and file), marked the pin edited, kept its source, and opened its page again`, after?.text === EDITED && after.edited === true && after.from === 'tool' && onDisk?.text === EDITED && onDisk.edited === true && (await page.getByTestId('memory-pin-text').innerText()).trim() === EDITED && (await hash()).includes('/pin/p1') && !(await hash()).endsWith('/edit'));
		check(`3f${at}: the page says it was edited`, (await page.getByTestId('memory-subtitle').innerText()).includes('edited'));

		// ---- remove, and Undo on the same page ---------------------------------------------------------------------------------------------
		await page.getByTestId('memory-pin-remove').click();
		await page.getByTestId('memory-pin-removed').waitFor({ timeout: 20000 });
		check(`4${at}: Remove took the pin out of the store's list and the page offers Undo`, !(await texts()).includes(EDITED) && (await view()).counts.active === 2 && (await page.getByTestId('memory-pin-undo').count()) === 1);
		if (width === 390) check(`4b${at}: Undo and Back to pins are at least 44px tall`, (await tall(page.getByTestId('memory-pin-undo'))) && (await tall(page.getByTestId('memory-pin-back'))));
		await page.getByTestId('memory-pin-undo').click();
		await page.getByTestId('memory-pin-text').waitFor({ timeout: 20000 });
		check(`4c${at}: Undo put the pin back, with its edit`, (await texts()).includes(EDITED) && (await view()).counts.active === 3 && (await page.getByTestId('memory-pin-text').innerText()).trim() === EDITED);
		await page.getByTestId('memory-pin-remove').click();
		await page.getByTestId('memory-pin-back').waitFor({ timeout: 20000 });
		await page.getByTestId('memory-pin-back').click();
		await page.getByTestId('memory-pin-row').first().waitFor({ timeout: 20000 });
		const left = await view();
		check(`4d${at}: back on the chat's page the count and the rows match the store again ("2 of 30", no row for the removed pin)`, left.counts.active === 2 && (await page.getByTestId('memory-pin-row').count()) === 2 && (await page.locator('[data-pin=p1]').count()) === 0 && (await page.getByTestId('memory-pins').locator('h2').innerText()).includes('2 of 30'));

		// ---- the older pins ----------------------------------------------------------------------------------------------------------------
		await page.getByTestId('memory-older-pins-row').locator('[data-testid=row-open]').click();
		await page.getByTestId('memory-older-row').first().waitFor({ timeout: 20000 });
		check(`5${at}: the older pins row opened its own page, with the one older pin the cap moved out`, (await hash()).endsWith(`/memory/chat/${CHAT}/older`) && (await page.getByTestId('memory-older-row').count()) === 1 && (await page.getByTestId('memory-older-row').innerText()).includes(P9) && (await noOverflow()));
		await page.getByTestId('memory-older-row').locator('[data-testid=row-open]').click();
		await page.getByTestId('memory-pin-restore').waitFor({ timeout: 20000 });
		check(`5b${at}: an older pin's page says the model does not read it and offers only Put back`, (await page.getByTestId('memory-pin-older').count()) === 1 && (await page.getByTestId('memory-pin-edit').count()) === 0 && (await page.getByTestId('memory-pin-remove').count()) === 0);
		if (width === 390) check(`5c${at}: Put back is at least 44px tall`, await tall(page.getByTestId('memory-pin-restore')));
		await page.getByTestId('memory-pin-restore').click();
		await page.getByTestId('memory-pin-edit').waitFor({ timeout: 20000 });
		const restored = await view();
		check(`5d${at}: Put back made it an active pin again (store), and the page now offers Edit and Remove`, restored.pins.some((p) => p.text === P9) && restored.counts.older === 0 && restored.counts.active === 3 && (await page.getByTestId('memory-pin-remove').count()) === 1);
		await onChat();
		check(`5e${at}: the chat's page now has three pins and no older pins row`, (await page.getByTestId('memory-pin-row').count()) === 3 && (await page.getByTestId('memory-older-pins-row').count()) === 0 && (await noOverflow()));
	}

	// ---- the Context tab's Pins row ----------------------------------------------------------------------------------------------------------
	for (const [width, height] of [[1440, 900], [390, 844]]) {
		const at = `@${width}`;
		P3ID = await (async () => { fs.rmSync(path.join(folder, 'pins.jsonl')); return seedPins(); })();
		const store = await view();
		await setViewport(app, page, width, height, 600);
		await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/chat/${CHAT}`);
		await page.waitForSelector('[aria-label="Context usage"]', { timeout: 30000 });
		await page.waitForTimeout(1500);
		await page.locator('[aria-label="Context usage"]:visible').first().click();
		await page.waitForSelector('[data-testid="context-rows"]', { timeout: 30000 });
		const rowSel = '[data-testid=context-row-pinned], [data-testid=context-pins]';
		await page.locator(rowSel).first().waitFor({ timeout: 30000 });
		check(`6${at}: the Context tab has ONE Pins row`, (await page.locator(rowSel).count()) === 1);
		check(`6b${at}: it says the count the store gives ("${store.counts.active} of ${store.counts.max}")`, (await page.locator(rowSel).first().innerText()).includes(`${store.counts.active} of ${store.counts.max}`));
		if (width === 390) check(`6c${at}: the row is at least 44px tall`, await tall(page.locator(rowSel)));
		check(`6d${at}: no horizontal overflow`, await noOverflow());
		// C-205: the row folds open in place; "Open all pins" is what goes to the Memory page
		await page.locator(rowSel).first().click();
		await page.getByTestId('context-pins-open-all').click();
		await page.getByTestId('memory-pins').waitFor({ timeout: 30000 });
		check(`6e${at}: "Open all pins" opened this chat's Memory page on its Pins`, (await hash()).includes(`/memory/chat/${CHAT}`) && (await page.getByTestId('memory-pin-row').count()) === store.counts.active);
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
