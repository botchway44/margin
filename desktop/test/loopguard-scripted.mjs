// The loop guard, deterministically. A well-behaved real model refuses to loop when told to, so this test
// replaces ONLY the model: every request to /v1/chat/completions is answered with the same tool call
// ("search for the same text"), forever. The real UI, the real permission flow and the real tool server
// (llama-server's grep_search, run in the opened folder) do the rest.
// Expected: 2 real searches, then the third identical call is blocked, three blocked calls in a row stop the
// run, and the model is never asked a sixth time.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
// POST /api/workspace needs the page token (C-265): fetch it the way the page does
const pageToken = (await (await fetch(STORE + '/api/ui-token', { headers: { Origin: process.env.LLAMA_UI_URL || 'http://127.0.0.1:8123', 'Sec-Fetch-Site': 'same-origin' } })).json()).token;
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': pageToken }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'lgs-proj-'));
fs.writeFileSync(path.join(proj, 'README.md'), '# nothing to find here\n');
const previous = (await get('/api/workspace/remembered')).path;
const wsBase = path.join(dataDir(), 'workspaces');
const wsBefore = new Set(fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []);
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
let modelAsked = 0;
let sawWarning = false;
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	await page.waitForTimeout(5000);
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);

	// the scripted model: the same tool call, every time
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		modelAsked++;
		const call = { index: 0, id: `call_${modelAsked}`, type: 'function', function: { name: 'grep_search', arguments: JSON.stringify({ pattern: 'zz-never-appears-qq', path: proj }) } };
		await route.fulfill({
			status: 200,
			headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
			body:
				chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: '', tool_calls: [call] }, finish_reason: null }] }) +
				chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }, timings: { prompt_n: 100, predicted_n: 20, prompt_ms: 10, predicted_ms: 10 } }) +
				'data: [DONE]\n\n'
		});
	});

	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Search this folder for zz-never-appears-qq.');
	await page.keyboard.press('Enter');

	let lastAsked = -1;
	let quietSince = Date.now();
	for (let i = 0; i < 150; i++) {
		await page.waitForTimeout(1000);
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		if (await page.getByText('Stopped: the model kept repeating the same call', { exact: false }).count()) sawWarning = true;
		if (modelAsked !== lastAsked) { lastAsked = modelAsked; quietSince = Date.now(); }
		if (modelAsked >= 3 && Date.now() - quietSince > 20000) break; // nothing new for 20 s: it has stopped
	}
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	const tool = convs.flatMap((c) => all.filter((m) => m.convId === c.id && m.role === 'tool'));
	const ran = tool.filter((m) => !m.content.startsWith('Blocked')).length;
	const blocked = tool.filter((m) => m.content.startsWith('Blocked: you already called')).length;
	console.log(`        the model was asked ${modelAsked} times | searches that really ran: ${ran} | blocked: ${blocked} | warning seen: ${sawWarning}`);
	if (tool[2]) console.log('        what the model was told:', tool[2].content.slice(0, 160));
	check('the first two identical searches really ran', ran === 2);
	check('the third and later identical searches were blocked, not run', blocked === 3);
	check('the run stopped after three blocked calls (the model was asked exactly 5 times, never a 6th)', modelAsked === 5);
	check('the user saw the warning that the run was stopped', sawWarning);
} finally {
	await app.close();
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
	}
	if (!(await post('/api/workspace', { path: previous || null })).ok) throw new Error('restoring the opened folder failed: the owner\'s store may still point at a test folder');
	for (const n of fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []) if (!wsBefore.has(n)) fs.rmSync(path.join(wsBase, n), { recursive: true, force: true });
	for (const d of [proj, profile]) fs.rmSync(d, { recursive: true, force: true });
}
console.log('restored: workspace =', (await get('/api/workspace/remembered')).path, '|', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
