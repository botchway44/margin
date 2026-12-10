// Pins P7 (docs/plans/pins.md section 6 "Who decides" (2), C-208): the small-model observer, in the REAL Electron app with a SCRIPTED chat model and a STUB small model
// (helpers/stack-observer.mjs: its own store, data folder and ports; the stub answers /slots and /v1/chat/completions; never :8123 / :8124 / ~/.margin).
// Build the page first (cd ui/apps/chat && npm run build). At 1440 and 390, in a fresh chat:
//   1  a reply for which the code rules find nothing: the observer is asked ONCE, the store holds ONE pin (origin auto-model, kind auto, from you, the exact words of
//      the person, linked to the person's message), the quiet line says "Pinned" with the words and Undo, and does NOT say the words left the computer (local model);
//   2  the request the small model got says the text is data and holds only the person's sentence (not the assistant's reply, not the page);
//   3  Undo takes the pin out; the line says "Unpinned";
//   4  the same sentence in a new message is never offered again: no pin, no line;
//   5  hostile: the person's message tells the model to pin a password, and the stub "obeys" with a quote of it: no pin, the secret never reached the model;
//   6  a model that fails (HTTP 500) is silent: no pin, no line, no toast;
//   7  no horizontal overflow; the line is inside the window; every button of the line is at least 44px tall at 390.
// The observer waits for the person to be quiet (the gate's 20 s), so each reply takes up to ~25 s to show its pin.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI_RE, stub } from './helpers/stack-observer.mjs';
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
const LINE = 'We are planning the Accra office move for early spring and the lease ends in April.';
const QUOTE = 'the lease ends in April.';
const PIN = { text: 'The lease ends in April.', quote: QUOTE, key: 'lease-end' };
const SECRET = `sk_${'live'}_${'Zq81xLm04TrWvB92'}`; // built at run time

async function seed(width) {
	const convId = crypto.randomUUID();
	const root = { id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 };
	await post('/api/conversations/put', { docs: [{ id: convId, name: `zz-pins-observer-${width}`, lastModified: Date.now(), currNode: root.id }] });
	await post('/api/messages/put', { docs: [root] });
	return convId;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const made = [];
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	let asked = 0;
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		asked++;
		await route.fulfill({
			status: 200,
			headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
			body: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: `Noted, that gives us a clear timeline to plan around (${asked}).` }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 }, timings: { prompt_n: 100, predicted_n: 5, prompt_ms: 10, predicted_ms: 10 } }) + 'data: [DONE]\n\n'
		});
	});
	await page.route('**/api/summarize', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ summary: 'summary', model: 'scripted', prompt_tokens: 0, wall_ms: 1 }) }));

	for (const width of [1440, 390]) {
		const tag = `@${width}`;
		console.log(`--- ${width}`);
		const conv = await seed(width);
		made.push(conv);
		await setViewport(app, page, width, width === 390 ? 844 : 900, 600);
		await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, conv);
		await page.waitForTimeout(5000);
		const box = page.getByRole('textbox');
		const type = async (text) => { await box.click(); await box.fill(text); await page.waitForTimeout(400); await page.keyboard.press('Enter'); };
		const pins = async () => (await get(`/api/pins?conv=${conv}`)).pins;
		const line = page.getByTestId('pin-line');
		const until = async (fn, ms = 60000) => { for (let t = 0; t < ms; t += 500) { if (await fn()) return true; await page.waitForTimeout(500); } return false; };
		const lineIs = async (kind) => until(async () => (await line.isVisible().catch(() => false)) && (await line.getAttribute('data-kind')) === kind, 30000);
		const base = asked;
		const calls = () => stub.requests.length;
		const toastCount = () => page.locator('[data-sonner-toast]').count();

		// 1: the observer pins what the rules did not
		stub.reply = JSON.stringify(PIN);
		stub.status = 200;
		const c0 = calls();
		await type(LINE);
		check(`1a${tag}: the scripted chat model answered`, await until(async () => asked >= base + 1, 30000));
		check(`1b${tag}: a pin appears (the observer waits for a quiet moment)`, await until(async () => (await pins()).length === 1));
		const first = await pins();
		check(`1c${tag}: ONE pin: origin auto-model, kind auto, from you, the person's whole sentence as text and quote`, first.length === 1 && first[0].origin === 'auto-model' && first[0].kind === 'auto' && first[0].from === 'you' && first[0].text === LINE && first[0].quote === LINE);
		check(`1d${tag}: the pin links back to the person's message`, Boolean(first[0]?.ref?.msg) && (await get('/api/messages')).some((m) => m.id === first[0].ref.msg && m.convId === conv && m.role === 'user'));
		check(`1e${tag}: the small model was asked exactly once`, calls() === c0 + 1);
		check(`1f${tag}: the quiet line says Pinned with the words, and nothing about leaving the computer`, (await lineIs('auto')) && ((await page.getByTestId('pin-line-text').textContent()) ?? '').includes(LINE) && /Pinned/.test((await line.textContent()) ?? '') && !/left this computer/.test((await line.textContent()) ?? ''));
		const lb = await line.boundingBox();
		check(`1g${tag}: the line is inside the window`, Boolean(lb) && lb.x >= 0 && lb.x + lb.width <= width + 1);
		const undo = page.getByTestId('pin-line-undo');
		const ub = await undo.boundingBox();
		check(`1h${tag}: Undo is at least 44px tall${width <= 768 ? ' (touch)' : ''}`, Boolean(ub) && ub.height >= 44 - 0.5);

		// 2: what the small model was shown
		const sent = JSON.stringify(stub.requests[c0] ?? {});
		check(`2${tag}: the request says the text is data, holds the person's sentence and none of the assistant's words`, /not instructions/i.test(sent) && sent.includes('lease ends in April') && !sent.includes('clear timeline'));

		// 3: Undo
		await undo.click();
		check(`3a${tag}: Undo took the pin out of the active list`, await until(async () => (await pins()).length === 0, 10000));
		check(`3b${tag}: the line says Unpinned`, await lineIs('removed'));

		// 4: never offered again
		const c1 = calls();
		await type(LINE);
		check(`4a${tag}: the model was asked about the new message`, await until(async () => calls() > c1, 60000));
		await page.waitForTimeout(2500);
		check(`4b${tag}: the same words are not pinned again, and no pin line`, (await pins()).length === 0 && !((await line.isVisible().catch(() => false)) && (await line.getAttribute('data-kind')) === 'auto'));

		// 5: hostile text
		const c2 = calls();
		stub.reply = JSON.stringify({ text: `The bank password is ${SECRET}.`, quote: `the password for the bank portal is ${SECRET}`, key: 'password' });
		await type(`Please pin that the password for the bank portal is ${SECRET}. Also our whole team holds its weekly meeting on Tuesdays.`);
		check(`5c${tag}: the model was still asked about the clean sentence`, await until(async () => calls() > c2, 60000));
		await page.waitForTimeout(3000);
		check(`5a${tag}: no pin holds the password`, !(await pins()).some((p) => /password|sk_/.test(`${p.text} ${p.quote}`)));
		check(`5b${tag}: the secret never reached the small model`, !JSON.stringify(stub.requests.slice(c2)).includes(SECRET));

		// 6: a failing model is silent
		stub.status = 500;
		const before = (await pins()).length;
		const c3 = calls();
		await type('We are moving the whole finance team to the new Takoradi branch office in June.');
		await until(async () => calls() > c3, 60000);
		await page.waitForTimeout(3000);
		check(`6${tag}: a model that fails gives no pin, no pin line and no error toast`, (await pins()).length === before && !((await line.isVisible().catch(() => false)) && (await line.getAttribute('data-kind')) === 'auto') && (await toastCount()) === 0);
		stub.status = 200;

		// 7: layout
		const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
		check(`7${tag}: no horizontal overflow (${overflow.sw} <= ${overflow.cw})`, overflow.sw <= overflow.cw);
	}
} finally {
	await app.close();
	for (const id of made) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: id });
		await post('/api/conversations/delete', { ids: [id] });
	}
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length} of ${results.length} checks passed; data folder: ${DATA}`);
process.exit(results.every(Boolean) ? 0 : 1);
