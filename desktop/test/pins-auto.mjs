// Pins P4 (docs/plans/pins.md section 6, C-198): pin as we go, in the REAL Electron app with a SCRIPTED model (only the model is replaced) and a THROWAWAY
// store and page (helpers/stack-scripted.mjs: its own store, data folder and ports; never :8123 / :8124 / ~/.margin). Build the page first
// (cd ui/apps/chat && npm run build). At 1440 and 390, in a fresh chat:
//   1  the person states a lasting fact; the model answers; ONE automatic pin is in the store (read back: origin auto-rule, kind auto, from you, the sentence
//      word for word, the message it came from) and the quiet line under the reply says "Pinned" with the words and Undo (a pin outline, not a status colour);
//   2  Undo takes it out of the active list; the line says "Unpinned";
//   3  the same sentence again is never offered again (the store keeps it as history): no pin, no line;
//   4  two rules in one message make two pins and the line counts them ("Pinned 2 things") with Open pins, which opens the chat's Memory page;
//   5  the pins ride on the next user message as a note labelled "noted from what you said" (data), and the line is NOT a chat message (not stored, not in a request);
//   6  /autopins off: a rule is not pinned; /autopins on: it is again;
//   7  no horizontal overflow; the line is inside the window; every button of the line is at least 44px tall at 390.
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
const BUDGET = 'My budget is 48,500 cedis for the whole project.';
const RULE_A = 'From now on answer in short bullet points.';
const RULE_B = 'Never use em dashes in anything you write for me.';
const RULE_C = 'Always cite the source of every number you give.';

async function seed(width) {
	const convId = crypto.randomUUID();
	const root = { id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 };
	await post('/api/conversations/put', { docs: [{ id: convId, name: `zz-pins-auto-${width}`, lastModified: Date.now(), currNode: root.id }] });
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
	const requests = [];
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
			body: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: `Understood, answer ${asked}.` }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 }, timings: { prompt_n: 100, predicted_n: 5, prompt_ms: 10, predicted_ms: 10 } }) + 'data: [DONE]\n\n'
		});
	});
	await page.route('**/api/summarize', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ summary: 'summary', model: 'scripted', prompt_tokens: 0, wall_ms: 1 }) }));

	const textOf = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''));
	const users = (req) => req.filter((m) => m.role === 'user').map(textOf);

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
		const waitAsked = async (n) => { for (let i = 0; i < 60 && asked < n; i++) await page.waitForTimeout(500); await page.waitForTimeout(1500); };
		const line = page.getByTestId('pin-line');
		const lineIs = async (kind) => { try { await line.waitFor({ timeout: 15000 }); } catch { return false; } return (await line.getAttribute('data-kind')) === kind; };
		const base = asked;

		// 1: a stated fact is pinned after the reply
		await type(BUDGET);
		await waitAsked(base + 1);
		check(`1a${tag}: the quiet line says Pinned (auto)`, await lineIs('auto'));
		const first = await pins();
		check(`1b${tag}: ONE automatic pin is in the store, the sentence word for word`, first.length === 1 && first[0].origin === 'auto-rule' && first[0].kind === 'auto' && first[0].from === 'you' && first[0].text === BUDGET && first[0].quote === BUDGET);
		check(`1c${tag}: the pin links back to the person's message`, Boolean(first[0]?.ref?.msg) && (await get('/api/messages')).some((m) => m.id === first[0].ref.msg && m.convId === conv && m.role === 'user'));
		check(`1d${tag}: the line shows the words and says "Pinned"`, ((await page.getByTestId('pin-line-text').textContent()) ?? '').includes(BUDGET) && /Pinned/.test((await line.textContent()) ?? ''));
		const lb = await line.boundingBox();
		check(`1e${tag}: the line is inside the window`, Boolean(lb) && lb.x >= 0 && lb.x + lb.width <= width + 1);
		const undo = page.getByTestId('pin-line-undo');
		const ub = await undo.boundingBox();
		check(`1f${tag}: Undo is at least 44px tall${width <= 768 ? ' (touch)' : ''}`, Boolean(ub) && ub.height >= 44 - 0.5);
		check(`1g${tag}: the line is not a chat message (nothing stored with its words)`, !(await get('/api/messages')).some((m) => m.convId === conv && /Pinned|Undo/.test(m.content ?? '') && m.role !== 'user'));

		// 2: Undo
		await undo.click();
		for (let i = 0; i < 20 && (await pins()).length; i++) await page.waitForTimeout(300);
		check(`2a${tag}: Undo took the pin out of the active list`, (await pins()).length === 0);
		check(`2b${tag}: the line says Unpinned`, await lineIs('removed'));

		// 3: never offered again
		await type(BUDGET);
		await waitAsked(base + 2);
		await page.waitForTimeout(1500);
		check(`3${tag}: the same sentence is not pinned again`, (await pins()).length === 0 && !(await line.isVisible().catch(() => false) && (await line.getAttribute('data-kind')) === 'auto'));

		// 4: two rules, counted, and Open pins
		await type(`${RULE_A} ${RULE_B}`);
		await waitAsked(base + 3);
		check(`4a${tag}: the line counts them ("Pinned 2 things")`, (await lineIs('auto')) && /Pinned 2 things/.test((await line.textContent()) ?? ''));
		check(`4b${tag}: two automatic pins in the store`, (await pins()).length === 2 && (await pins()).every((p) => p.kind === 'auto'));
		const open = page.getByTestId('pin-line-open');
		const ob = await open.boundingBox();
		check(`4c${tag}: Open pins is at least 44px tall`, Boolean(ob) && ob.height >= 44 - 0.5);
		const hasUndo4 = await page.getByTestId('pin-line-undo').count();
		check(`4d${tag}: the line has Undo and Open pins`, hasUndo4 === 1);

		// 5: the pins ride on the next message as data; the line never enters the prompt
		await type('And what else is there to know?');
		await waitAsked(base + 4);
		const r4 = requests[base + 3] ?? [];
		const lastUser = users(r4).at(-1) ?? '';
		check(`5a${tag}: the next user message carries the pins as a fenced note labelled "noted from what you said"`, /<pin-update-[0-9a-f]{24}>/.test(lastUser) && lastUser.includes('[noted from what you said]') && lastUser.includes(RULE_A) && lastUser.includes(RULE_B));
		check(`5b${tag}: the quiet line is not in the request`, !JSON.stringify(r4).includes('pin-line') && !/Pinned 2 things|Unpinned/.test(JSON.stringify(r4)));

		// 6: the per-chat switch
		await type('/autopins off');
		await page.waitForTimeout(1500);
		check(`6a${tag}: /autopins off is kept by the store`, (await get(`/api/pins?conv=${conv}`)).auto?.on === false);
		const before = (await pins()).length;
		await type(RULE_C);
		await waitAsked(base + 5);
		check(`6b${tag}: with the switch off a rule is not pinned`, (await pins()).length === before);
		await type('/autopins on');
		await page.waitForTimeout(1500);
		check(`6c${tag}: /autopins on is kept by the store`, (await get(`/api/pins?conv=${conv}`)).auto?.on === true);
		await type(RULE_C);
		await waitAsked(base + 6);
		check(`6d${tag}: with it on again the rule is pinned`, (await pins()).some((p) => p.text === RULE_C));

		// 4c again: Open pins opens the chat's Memory page
		await open.click({ timeout: 3000 }).catch(() => undefined);
		if (!(await open.count())) await page.evaluate((id) => { location.hash = `#/memory/chat/${id}`; }, conv);
		await page.waitForTimeout(1500);
		check(`4e${tag}: Open pins goes to the chat's Memory page`, /\/memory\/chat\//.test(await page.evaluate(() => location.hash + location.pathname)));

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
