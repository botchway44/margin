// The Search dialog (Cmd+K) asks the chat store's ranked word index (SQLite FTS5), in the REAL Electron app, against a THROWAWAY stack
// (helpers/stack.mjs: its own store, data folder, ports and profile). It never touches :8124, :8123 or ~/.margin, and no model is used.
// At 1440, 1024, 768 and 390 wide, with chats made through the store's API:
//   - "In messages" lists a chat once, found by what was said in it; the person's own words rank above the model's (state: DOM order);
//     the matched words are marked in the snippet; a chat found by its NAME stays in "Chats" and is not listed twice
//   - the search is ONE request to /api/search/messages (group=chat), and the app reads no chat's messages to answer it
//   - a private tool result is never found; a second page loads at the end of the list (25 chats, 20 a page)
//   - the pin on a found chat still pins it, and opening a found chat still goes to it
//   - no sideways overflow, the rows are at least 44px tall on a phone width
// States are read from DOM attributes and the store, never from wording.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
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

// zebrafish: one chat found by its NAME and its words, one where the PERSON said it, one where only the MODEL said it
await seed('named', 'Zebrafish care', [['user', 'how often do I feed them'], ['assistant', 'Zebrafish eat twice a day.']]);
await seed('person', 'Aquarium heater', [['user', 'my zebrafish tank is too cold'], ['assistant', 'Use a small heater.']]);
await seed('model', 'Pets', [['user', 'tell me about small fish'], ['assistant', 'A zebrafish is a good first fish and easy to keep.']]);
// a private tool result: its words must never be found
await seed('private', 'Inbox', [['user', 'read my mail'], ['assistant', ''], ['tool', 'PRIVATEBODY the quarterly figures are attached'], ['assistant', 'Done.']]);
// 25 chats with the same word, to page (20 a page, one row per chat even with two messages each)
for (let n = 0; n < 25; n++) await seed(`pel${String(n).padStart(2, '0')}`, `Birds ${n}`, [['user', `pelican number ${n}`], ['assistant', `The pelican ${n} is a large water bird.`]]);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 90000 });
	const reads = { search: [], messagesRead: 0 };
	page.on('request', (r) => {
		if (r.url().startsWith(`${STORE}/api/search/messages`)) reads.search.push(r.url());
		if (r.url().startsWith(`${STORE}/api/messages/query`)) reads.messagesRead++;
	});
	const settle = (ms = 600) => page.waitForTimeout(ms);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const dialog = page.getByRole('dialog');
	const ids = () => page.getByTestId('search-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-entry-id')));
	const messageRows = async () => (await ids()).filter((id) => id.startsWith('message-'));
	const search = async (text) => {
		const input = dialog.locator('input').first();
		await input.fill('');
		await input.fill(text);
		await settle(900);
	};

	for (const w of [1440, 1024, 768, 390]) {
		await setViewport(app, page, w, w === 390 ? 800 : 900, 600);
		await page.keyboard.press('Meta+k');
		await dialog.locator('input').first().waitFor({ timeout: 8000 });
		const before = reads.search.length;
		const scanned = reads.messagesRead;
		await search('zebrafish');
		check(`@${w}: the person's words rank above the model's (In messages: ${(await messageRows()).join(', ')})`, Boolean(await wait(async () => { const m = await messageRows(); return m.indexOf('message-person') >= 0 && m.indexOf('message-person') < m.indexOf('message-model'); }, 8000)));
		const all = await ids();
		check(`@${w}: a chat found by its name is in Chats and not listed twice`, all.includes('chat-named') && !all.includes('message-named'));
		check(`@${w}: a found chat shows its snippet with the matched word marked`, (await page.locator('[data-entry-id="message-person"] [data-testid="search-snippet-hit"]').count()) > 0);
		check(`@${w}: one request to the word index, and no chat's messages were read to answer`, reads.search.slice(before).some((u) => u.includes('group=chat') && u.includes('kind=message')) && reads.messagesRead === scanned);
		check(`@${w}: no sideways overflow`, await noOverflow());
		const box = await page.locator('[data-entry-id="message-person"]').boundingBox();
		check(`@${w}: the row is ${w <= 768 ? 'at least 44px tall' : 'a normal row'} (${Math.round(box?.height ?? 0)}px)`, Boolean(box) && (w > 768 || box.height >= 44));

		await search('PRIVATEBODY');
		check(`@${w}: a private tool result is never found`, (await messageRows()).length === 0 && !(await ids()).includes('chat-private'));

		await search('pelican');
		check(`@${w}: first page is 20 chats, one row each`, Boolean(await wait(async () => (await messageRows()).length === 20, 8000)));
		await page.getByTestId('search-messages-load-more').click({ timeout: 4000 }).catch(() => {});
		check(`@${w}: the end of the list loads the other 5 (25 rows, none twice)`, Boolean(await wait(async () => { const m = await messageRows(); return m.length === 25 && new Set(m).size === 25; }, 8000)));
		await page.keyboard.press('Escape');
		await settle(400);
	}

	// the existing behaviour: pin a found chat without opening it, and open one
	await setViewport(app, page, 1440, 900, 600);
	await page.keyboard.press('Meta+k');
	await dialog.locator('input').first().waitFor({ timeout: 8000 });
	await search('zebrafish');
	await wait(async () => (await messageRows()).includes('message-person'), 8000);
	const row = page.locator('[data-entry-id="message-person"]');
	await row.hover();
	await row.getByTestId('search-pin').click();
	check('pin on a found chat pins it in the store', Boolean(await wait(async () => (await (await fetch(`${STORE}/api/conversations`)).json()).find((c) => c.id === 'person')?.pinned === true, 8000)));
	await row.click();
	check('opening a found chat goes to it', Boolean(await wait(() => page.evaluate(() => location.hash.includes('/chat/person')), 8000)));
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
