// Compaction in the middle of a long run, in the real app and with the real tool server, with ONLY the model replaced
// by a scripted one (14 file reads of ~20,000 characters each, then "ALL DONE") and the summary writer replaced by a fixed answer.
// Expected: when the run passes the auto-compact point (the default 70%) of the window the older part is replaced by the summary in the NEXT request only,
// every request stays valid (each tool result keeps its call), the newest read is still there, and the stored chat keeps all 14.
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
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'midrun-proj-'));
const lines = [];
for (let i = 1; i <= 6000; i++) lines.push(`L${String(i).padStart(5, '0')} ${'abcdefghij'.repeat(4)}`); // 46 characters a line
fs.writeFileSync(path.join(proj, 'big.txt'), lines.join('\n') + '\n');
const previous = (await get('/api/workspace/remembered')).path;
const wsBase = path.join(dataDir(), 'workspaces');
const wsBefore = new Set(fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []);
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const READS = 14;
const PER = 450; // lines per read, about 20,000 characters

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const requests = []; // the messages of each model call
const summaries = [];
let asked = 0;
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	await page.waitForTimeout(5000);
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);

	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		requests.push(body.messages ?? []);
		asked++;
		const done = asked > READS;
		const start = (asked - 1) * PER + 1;
		const call = { index: 0, id: `call_${asked}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: path.join(proj, 'big.txt'), start_line: start, end_line: start + PER - 1 }) } };
		const delta = done ? { role: 'assistant', content: 'ALL DONE' } : { role: 'assistant', content: '', tool_calls: [call] };
		await route.fulfill({
			status: 200,
			headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
			body: chunk({ choices: [{ index: 0, delta, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: done ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }, timings: { prompt_n: 100, predicted_n: 20, prompt_ms: 10, predicted_ms: 10 } }) + 'data: [DONE]\n\n'
		});
	});
	await page.route('**/api/summarize', async (route) => {
		let body = {};
		try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* not json */ }
		summaries.push(body);
		await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ summary: 'MIDRUN-SUMMARY-TEXT: the file was read in ranges; earlier ranges are done.', model: 'scripted', prompt_tokens: 0, wall_ms: 1 }) });
	});

	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Read big.txt in ranges until you have read a lot of it.');
	await page.keyboard.press('Enter');
	for (let i = 0; i < 240; i++) {
		await page.waitForTimeout(1000);
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		if (asked > READS) { await page.waitForTimeout(4000); break; }
	}

	const sizes = requests.map((m) => m.length);
	const chars = requests.map((m) => m.reduce((n, x) => n + JSON.stringify(x.content ?? '').length, 0));
	console.log('        model asked', asked, 'times; messages per request:', sizes.join(' '));
	console.log('        request size in characters (thousands):', chars.map((c) => Math.round(c / 1000)).join(' '));
	const firstWithSummary = requests.findIndex((m) => m.some((x) => typeof x.content === 'string' && x.content.includes('MIDRUN-SUMMARY-TEXT')));
	console.log('        first request that carries the summary: #', firstWithSummary + 1);
	check('1: the run finished (the model gave its final answer)', asked > READS);
	check('2: a summary was asked for in the middle of the run', summaries.length >= 1);
	check('3: a later request carries the summary', firstWithSummary > 0);
	check('4: that request is smaller than the one before it (the run was shortened)', firstWithSummary > 0 && sizes[firstWithSummary] < sizes[firstWithSummary - 1] && chars[firstWithSummary] < chars[firstWithSummary - 1]);
	const paired = (msgs) => { const seen = new Set(); for (const m of msgs) { if (m.role === 'assistant') for (const c of m.tool_calls ?? []) seen.add(c.id); if (m.role === 'tool' && !seen.has(m.tool_call_id)) return false; } return true; };
	check('5: every request kept each tool result together with its call', requests.every(paired));
	const last = requests.at(-1) ?? [];
	const newestMark = `L${String((READS - 1) * PER + 1).padStart(5, '0')}`; // first line of the newest read
	check('6: the newest file read is still in the final request, word for word', last.some((m) => m.role === 'tool' && String(m.content).includes(newestMark)));
	check('7: the oldest file read is NOT in the final request (it was summarized)', !last.some((m) => m.role === 'tool' && String(m.content).includes('L00001 ')));
	check('8: the summary writer was never sent a system message', summaries.every((s) => (s.messages ?? []).every((m) => m.role !== 'system')));
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const stored = (await get('/api/messages')).filter((m) => convs.some((c) => c.id === m.convId) && m.role === 'tool');
	check(`9: the stored chat still has every tool result (${stored.length} of ${READS})`, stored.length >= READS);
	const log = (await get('/api/log?tail=100&kind=compaction.midrun')).map((e) => e.kind);
	check('10: the run log shows the mid-run compaction start and ok', log.includes('compaction.midrun_start') && log.includes('compaction.midrun_ok'));
} finally {
	await app.close();
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
		fs.rmSync(path.join(dataDir(), 'chats', c.id), { recursive: true, force: true });
	}
	if (!(await post('/api/workspace', { path: previous || null })).ok) throw new Error('restoring the opened folder failed: the owner\'s store may still point at a test folder');
	for (const n of fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []) if (!wsBefore.has(n)) fs.rmSync(path.join(wsBase, n), { recursive: true, force: true });
	for (const d of [proj, profile]) fs.rmSync(d, { recursive: true, force: true });
}
console.log('restored: workspace =', (await get('/api/workspace/remembered')).path, '|', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
