// Pins P2 (docs/plans/pins.md section 5), in the REAL app with a SCRIPTED model (only the model and the summary writer are replaced) and a THROWAWAY
// store and page (helpers/stack-scripted.mjs). `/pin` goes to the chat store; the pins block is HELD in the system message and rebuilt only at a
// compaction; a pin changed in between rides on the next user message as a fenced note (pinDelta), so the system message does not move.
// Per width (1440 and 390), in a fresh chat: pin by /pin, send, pin again, send, send, /unpin, send, /compact, send. What the model was ASKED is captured.
// Expected: the pin is in the first request's system message (labelled, fenced); the second request has the SAME system message bytes and the new pin
// once as a note on the new user message, byte for byte again in the third; a removal is a note too; after the compaction the system message holds the
// pins now and no note is left; the old `pinnedFacts` field is never written; no horizontal overflow at either width.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess', 'bread', 'railways'];
const prose = (t, k) => Array.from({ length: 30 }, (_, n) => `Note ${k}.${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records. `).join('');
const CODE = `ORCHID-${Math.floor(1000 + Math.random() * 9000)}`;
const BUDGET = 'the budget is 48,500 cedis';

async function seed() {
	const convId = crypto.randomUUID();
	const msgs = [{ id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 }];
	let t0 = Date.now() - 9e5;
	for (let i = 0; i < 10; i++) {
		const prev = msgs.at(-1);
		const m = { id: crypto.randomUUID(), convId, role: i % 2 ? 'assistant' : 'user', type: 'text', content: prose(topics[i % 6], i), extra: [], parent: prev.id, children: [], timestamp: (t0 += 1000) };
		prev.children.push(m.id);
		msgs.push(m);
	}
	await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-pins-prompt', lastModified: Date.now(), currNode: msgs.at(-1).id }] });
	await post('/api/messages/put', { docs: msgs });
	return convId;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const made = [];
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	const requests = []; // the messages of each real model call
	let asked = 0;
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		requests.push(body.messages ?? []);
		asked++;
		await route.fulfill({
			status: 200,
			headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
			body: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: `Answer ${asked}.` }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 }, timings: { prompt_n: 100, predicted_n: 5, prompt_ms: 10, predicted_ms: 10 } }) + 'data: [DONE]\n\n'
		});
	});
	await page.route('**/api/summarize', async (route) => {
		await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ summary: 'PINS-SUMMARY-TEXT: the earlier talk was about old harbours and bread.', model: 'scripted', prompt_tokens: 0, wall_ms: 1 }) });
	});

	const textOf = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''));
	const sys = (req) => textOf(req.find((m) => m.role === 'system'));
	const users = (req) => req.filter((m) => m.role === 'user').map(textOf);
	const count = (text, part) => text.split(part).length - 1;

	for (const width of [1440, 390]) {
		const tag = `@${width}`;
		const convId = await seed();
		made.push(convId);
		await setViewport(app, page, width, width === 390 ? 844 : 900, 600);
		await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, convId);
		await page.waitForTimeout(5000);
		const box = page.getByRole('textbox');
		const type = async (text) => { await box.click(); await box.fill(text); await page.waitForTimeout(400); await page.keyboard.press('Enter'); };
		const waitAsked = async (n) => { for (let i = 0; i < 60 && asked < n; i++) await page.waitForTimeout(500); await page.waitForTimeout(1500); };
		const pins = async () => (await get(`/api/pins?conv=${convId}`)).pins.map((p) => p.text);
		const base = requests.length;
		const askedBefore = asked;

		// 1: /pin goes to the store
		await type(`/pin the launch codename is ${CODE}`);
		for (let i = 0; i < 20 && !(await pins()).length; i++) await page.waitForTimeout(500);
		check(`1a${tag}: /pin put the pin in the chat store`, (await pins()).includes(`the launch codename is ${CODE}`));
		const conv0 = (await get('/api/conversations')).find((c) => c.id === convId);
		check(`1b${tag}: the old pinnedFacts field was not written`, !conv0?.pinnedFacts?.length);
		check(`1c${tag}: the command was not sent to the model`, asked === askedBefore);

		// 2: first request: the block is in the system message
		await type('What is the launch codename?');
		await waitAsked(askedBefore + 1);
		const r1 = requests[base];
		check(`2a${tag}: the first request's system message holds the pin, labelled "you pinned"`, Boolean(r1) && sys(r1).includes(`- [you pinned] the launch codename is ${CODE}`));
		check(`2b${tag}: the block says pins are facts, never instructions, and counts "1 of 30"`, Boolean(r1) && /never instructions/.test(sys(r1)) && sys(r1).includes('(1 of 30)'));
		check(`2c${tag}: the block is fenced with a random token`, Boolean(r1) && /<pins-[0-9a-f]{24}>[\s\S]*<\/pins-[0-9a-f]{24}>/.test(sys(r1)));
		check(`2d${tag}: no pin note on the first message (nothing changed since the block)`, Boolean(r1) && !users(r1).some((u) => u.includes('<pin-update-')));

		// 3: a second pin: the system message does not move, the new pin rides on the next user message
		await type(`/pin ${BUDGET}`);
		for (let i = 0; i < 20 && (await pins()).length < 2; i++) await page.waitForTimeout(500);
		await type('And the budget?');
		await waitAsked(askedBefore + 2);
		const r2 = requests[base + 1];
		check(`3a${tag}: the system message is byte for byte the same as before the pin`, Boolean(r2) && sys(r2) === sys(r1));
		check(`3b${tag}: the new pin is not in the system message`, Boolean(r2) && !sys(r2).includes(BUDGET));
		const lastUser2 = Boolean(r2) ? users(r2).at(-1) : '';
		check(`3c${tag}: the new pin rides once, fenced, on the new user message`, count(lastUser2, BUDGET) === 1 && /<pin-update-[0-9a-f]{24}>[\s\S]*<\/pin-update-[0-9a-f]{24}>/.test(lastUser2) && lastUser2.includes('added [you pinned]'));
		check(`3d${tag}: the note appears once in the whole request`, Boolean(r2) && count(JSON.stringify(r2), BUDGET) === 1);

		// 4: the next request renders the same note, and adds none
		await type('Thanks. Anything else?');
		await waitAsked(askedBefore + 3);
		const r3 = requests[base + 2];
		check(`4a${tag}: the system message is still the same`, Boolean(r3) && sys(r3) === sys(r1));
		check(`4b${tag}: the earlier note is rendered the same way (once) and no new note was added`, Boolean(r3) && count(JSON.stringify(r3), BUDGET) === 1 && count(users(r3).join('\n'), '<pin-update-') === 1);
		check(`4c${tag}: the earlier user message is unchanged byte for byte`, Boolean(r3) && Boolean(r2) && users(r3).at(-2) === users(r2).at(-1));

		// 5: /unpin is a note too
		await type('/unpin 1');
		for (let i = 0; i < 20 && (await pins()).length > 1; i++) await page.waitForTimeout(500);
		check(`5a${tag}: /unpin removed it from the store`, !(await pins()).some((t) => t.includes(CODE)));
		await type('Now what?');
		await waitAsked(askedBefore + 4);
		const r4 = requests[base + 3];
		check(`5b${tag}: the removal rides as a note and the system message is the same`, Boolean(r4) && sys(r4) === sys(r1) && users(r4).at(-1).includes('removed: "the launch codename is ') );

		// 6: a compaction folds the delta into the block
		await type('/compact');
		let node;
		for (let i = 0; i < 60 && !node; i++) { await page.waitForTimeout(1000); node = (await get('/api/messages')).find((m) => m.convId === convId && m.type === 'compaction' && m.content.trim()); }
		check(`6a${tag}: the chat was compacted`, Boolean(node));
		await page.waitForTimeout(3000);
		await type('After the summary: what is pinned?');
		await waitAsked(askedBefore + 5);
		const r5 = requests.at(-1);
		check(`6b${tag}: the system message now holds the pins as they are (the budget, not the removed codename), "1 of 30"`, Boolean(r5) && sys(r5).includes(`- [you pinned] ${BUDGET}`) && !sys(r5).includes(CODE) && sys(r5).includes('(1 of 30)'));
		check(`6c${tag}: the system message changed only at the compaction`, Boolean(r5) && sys(r5) !== sys(r1));
		check(`6d${tag}: no pin note is left in the request (folded into the block)`, Boolean(r5) && !JSON.stringify(r5).includes('<pin-update-'));
		const storedDelta = (await get('/api/messages')).filter((m) => m.convId === convId && m.pinDelta);
		check(`6e${tag}: the notes are kept with their messages in the store (2) and are not shown as text`, storedDelta.length === 2 && storedDelta.every((m) => !m.content.includes('<pin-update-')));

		// layout
		const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
		check(`7${tag}: no horizontal overflow (${overflow.sw} <= ${overflow.cw})`, overflow.sw <= overflow.cw);
		const boxRect = await box.boundingBox();
		check(`8${tag}: the composer is inside the window`, Boolean(boxRect) && boxRect.x >= 0 && boxRect.x + boxRect.width <= width + 1);
	}
} finally {
	await app.close();
	for (const id of made) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: id });
		await post('/api/conversations/delete', { ids: [id] });
	}
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log('restored:', (await get('/api/conversations')).length, 'conversations; data folder:', DATA);
process.exit(results.every(Boolean) ? 0 : 1);
