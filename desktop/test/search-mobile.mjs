// The phone's Search page (#/search) uses the SAME two sections and routes as the Search dialog: Chats (names only, scope=name)
// and In messages (the ranked word index, group=chat, hl=1, one row per chat, marked snippet, 20 a page, Load more).
// Real Electron app against a THROWAWAY stack (helpers/stack.mjs: own store, data folder, ports and profile); no model is used.
//   @390 (a phone): both sections, snippet marks, pin that does not open the row, open on tap, Load more (25 chats, 20 a page),
//        a private tool result is never found, the empty state, a failed search shows its error and can be retried,
//        tap targets >= 44px, no sideways overflow
//   @768 / 1024 / 1440: the page is a phone page: it hands over to a new chat (the dialog is the search there), still no overflow
// States are read from DOM attributes, the store and the requests made, never from wording.
import { electron } from './helpers/launch.mjs';
import { STORE, UI, UI_RE } from './helpers/stack.mjs';
import { setViewport } from './helpers/window.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 15000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };

const now = Date.now();
let clock = now - 10_000_000;
const seed = async (id, name, turns, extra = {}) => {
	const root = { id: `${id}-root`, convId: id, role: 'system', type: 'root', content: '', parent: null, children: [`${id}-1`], timestamp: (clock += 1000) };
	const msgs = turns.map(([role, content], i) => ({ id: `${id}-${i + 1}`, convId: id, role, type: 'text', content, parent: i ? `${id}-${i}` : root.id, children: i + 1 < turns.length ? [`${id}-${i + 2}`] : [], timestamp: (clock += 1000) }));
	await post('/api/messages/put', { docs: [root, ...msgs] });
	await post('/api/conversations/put', { docs: [{ id, name, lastModified: (clock += 1000), currNode: msgs.at(-1).id, ...extra }] });
};

await seed('named', 'Zebrafish care', [['user', 'how often do I feed them'], ['assistant', 'Zebrafish eat twice a day.']]);
await seed('person', 'Aquarium heater', [['user', 'my zebrafish tank is too cold'], ['assistant', 'Use a small heater.']]);
await seed('model', 'Pets', [['user', 'tell me about small fish'], ['assistant', 'A zebrafish is a good first fish and easy to keep.']]);
await seed('private', 'Inbox', [['user', 'read my mail'], ['assistant', ''], ['tool', 'PRIVATEBODY the quarterly figures are attached'], ['assistant', 'Done.']]);
for (let n = 0; n < 25; n++) await seed(`pel${String(n).padStart(2, '0')}`, `Birds ${n}`, [['user', `pelican number ${n}`], ['assistant', `The pelican ${n} is a large water bird.`]]);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 90000 });
	const reads = { search: [], names: [], messagesRead: 0 };
	page.on('request', (r) => {
		const url = r.url();

		if (url.startsWith(`${STORE}/api/search/messages`)) reads.search.push(url);
		if (url.startsWith(`${STORE}/api/conversations?`) && url.includes('q=')) reads.names.push(url);
		if (url.startsWith(`${STORE}/api/messages/query`)) reads.messagesRead++;
	});
	const settle = (ms = 600) => page.waitForTimeout(ms);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const openSearch = async () => { await page.evaluate(() => { location.hash = '#/search'; location.reload(); }); await settle(1500); };
	const ids = (section) => page.locator(`[data-testid="search-page"] ${section ? `[data-section="${section}"] ` : ''}[data-testid="search-row"]`).evaluateAll((els) => els.map((e) => e.getAttribute('data-entry-id')));
	const input = () => page.locator('input').first();
	const type = async (text) => { await input().fill(''); await input().fill(text); await settle(900); };

	// the page is for a phone: wider than that it hands over to a new chat, because the dialog is the search there
	for (const w of [1440, 1024, 768]) {
		await setViewport(app, page, w, 900, 600);
		await openSearch();
		check(`@${w}: the phone page is not shown (the search dialog is the search here)`, Boolean(await wait(() => page.evaluate(() => !location.hash.includes('/search')), 8000)));
		check(`@${w}: no sideways overflow`, await noOverflow());
	}

	await setViewport(app, page, 390, 800, 600);
	await openSearch();
	await input().waitFor({ timeout: 10000 });
	check('@390: the page stays on /search', await page.evaluate(() => location.hash.includes('/search')));
	check('@390: before typing nothing is listed', (await ids()).length === 0);

	const before = reads.search.length;
	const namesBefore = reads.names.length;
	const scanned = reads.messagesRead;
	await type('zebrafish');
	await wait(async () => (await ids('messages')).includes('message-person'), 8000);
	const named = await ids('chats');
	const said = await ids('messages');
	check(`@390: Chats holds the chat found by its name (${named.join(', ')})`, named.includes('chat-named'));
	check(`@390: In messages holds the other two, the person's words first (${said.join(', ')})`, said.indexOf('message-person') >= 0 && said.indexOf('message-person') < said.indexOf('message-model'));
	check('@390: a chat found by its name is not listed twice', !said.includes('message-named'));
	check('@390: a found chat shows its snippet with the matched word marked', (await page.locator('[data-entry-id="message-person"] [data-testid="search-snippet-hit"]').count()) > 0);
	check('@390: a name-only row has no snippet', (await page.locator('[data-entry-id="chat-named"] [data-testid="search-snippet-hit"]').count()) === 0);
	check('@390: Chats asked the store for NAMES only (scope=name)', reads.names.slice(namesBefore).some((u) => u.includes('scope=name')));
	check('@390: In messages is one request to the ranked index, and no chat was read to answer', reads.search.slice(before).some((u) => u.includes('group=chat') && u.includes('kind=message') && u.includes('hl=1')) && reads.messagesRead === scanned);
	check('@390: no sideways overflow', await noOverflow());
	const rowBox = await page.locator('[data-entry-id="message-person"]').boundingBox();
	const pinBox = await page.locator('[data-entry-id="message-person"] [data-testid="search-pin"]').boundingBox();
	check(`@390: the row (${Math.round(rowBox?.height ?? 0)}px) and its pin (${Math.round(pinBox?.height ?? 0)}x${Math.round(pinBox?.width ?? 0)}px) are tap targets of 44px or more`, Boolean(rowBox && pinBox) && rowBox.height >= 44 && pinBox.height >= 44 && pinBox.width >= 44);
	check('@390: the pin is inside the row on screen', Boolean(rowBox && pinBox) && pinBox.x >= rowBox.x && pinBox.x + pinBox.width <= rowBox.x + rowBox.width + 1);

	await type('PRIVATEBODY');
	check('@390: a private tool result is never found', (await ids('messages')).length === 0 && !(await ids()).includes('chat-private'));
	check('@390: the empty answer is its own state', Boolean(await wait(() => page.getByTestId('search-empty').count(), 6000)));

	await type('pelican');
	check('@390: first page is 20 chats, one row each', Boolean(await wait(async () => (await ids('messages')).length === 20, 8000)));
	await page.getByTestId('search-messages-load-more').click({ timeout: 4000 }).catch(() => {});
	check('@390: Load more brings the other 5 (25 rows, none twice)', Boolean(await wait(async () => { const m = await ids('messages'); return m.length === 25 && new Set(m).size === 25; }, 8000)));
	check('@390: still no sideways overflow with 25 rows', await noOverflow());

	// a failed search says so, with a way forward, and is not shown as "no results"
	await page.route(`${STORE}/api/search/messages*`, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"search failed"}' }));
	await type('zebrafish');
	check('@390: a failed message search shows its error and a retry, not "no results"', Boolean(await wait(async () => (await page.getByTestId('search-messages-more-error').count()) > 0 && (await page.getByTestId('search-empty').count()) === 0, 6000)));
	await page.unroute(`${STORE}/api/search/messages*`);
	await page.getByTestId('search-messages-load-more').click({ timeout: 4000 }).catch(() => {});
	check('@390: retrying brings the results back', Boolean(await wait(async () => (await ids('messages')).includes('message-person') && (await page.getByTestId('search-messages-more-error').count()) === 0, 8000)));

	// the pin pins without opening; a tap on the row opens the chat
	const hashBefore = await page.evaluate(() => location.hash);
	await page.locator('[data-entry-id="message-person"] [data-testid="search-pin"]').tap().catch(() => page.locator('[data-entry-id="message-person"] [data-testid="search-pin"]').click());
	check('@390: pin pins the chat in the store', Boolean(await wait(async () => (await (await fetch(`${STORE}/api/conversations`)).json()).find((c) => c.id === 'person')?.pinned === true, 8000)));
	check('@390: the pin shows pinned and the page did not navigate', (await page.locator('[data-entry-id="message-person"] [data-testid="search-pin"]').getAttribute('data-pinned')) === 'true' && (await page.evaluate(() => location.hash)) === hashBefore);
	await page.locator('[data-entry-id="message-person"]').click({ position: { x: 40, y: 20 } });
	check('@390: tapping a found chat opens it', Boolean(await wait(() => page.evaluate(() => location.hash.includes('/chat/person')), 8000)));
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
