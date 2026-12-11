// Two things, in the real app, with the model server replaced where it would only get in the way:
//  A. a request the server refuses (the exact 400 from the user's log) is written to the run log with the shape of the request
//  B. after a compaction while the model is busy, the context gauge no longer shows the old size (the node gets an estimate)
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
// POST /api/workspace needs the page token (C-265): fetch it the way the page does
const pageToken = (await (await fetch(STORE + '/api/ui-token', { headers: { Origin: process.env.LLAMA_UI_URL || 'http://127.0.0.1:8123', 'Sec-Fetch-Site': 'same-origin' } })).json()).token;
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': pageToken }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const previous = (await get('/api/workspace/remembered')).path;
await post('/api/workspace', { path: null });
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const failedBefore = (await get('/api/log?tail=500&kind=request_failed')).length;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
let synthetic = null;
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	const box = page.getByRole('textbox');

	// ---- A: the server refuses a request
	await page.route('**/v1/chat/completions', (route) => route.request().method() !== 'POST' ? route.continue() : route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 400, message: 'Cannot have 2 or more assistant messages at the end of the list.', type: 'invalid_request_error' } }) }));
	await box.click();
	await box.fill('hello there');
	await page.keyboard.press('Enter');
	let entry;
	for (let i = 0; i < 20 && !entry; i++) {
		await page.waitForTimeout(1000);
		const all = await get('/api/log?tail=500&kind=request_failed');
		if (all.length > failedBefore) entry = all.at(-1);
	}
	check('A1: the refused request is in the run log', Boolean(entry));
	if (entry) {
		console.log('        ', JSON.stringify(entry).slice(0, 300));
		check('A2: the log has the status and the server\'s own message', entry.data.status === 400 && /2 or more assistant messages/.test(entry.data.error));
		check('A3: the log has the shape of the request (roles, no text)', Array.isArray(entry.data.tail) && entry.data.tail.length > 0 && !JSON.stringify(entry).includes('hello there'));
		check('A4: the log says which chat it was', Boolean(entry.conv));
	}
	await page.unroute('**/v1/chat/completions');
	await page.getByRole('button', { name: 'Close' }).click().catch(() => {});

	// ---- B: compaction while the model is "busy"
	const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses'];
	const prose = (t, k) => Array.from({ length: 75 }, (_, n) => `Note ${k}.${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records and passed their lessons on. `).join('');
	synthetic = crypto.randomUUID();
	const msgs = [{ id: crypto.randomUUID(), convId: synthetic, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 }];
	let t = Date.now() - 9e5;
	for (let i = 0; i < 12; i++) {
		const prev = msgs.at(-1);
		const m = { id: crypto.randomUUID(), convId: synthetic, role: i % 2 ? 'assistant' : 'user', type: 'text', content: prose(topics[i % 10], i), extra: [], parent: prev.id, children: [], timestamp: (t += 1000) };
		prev.children.push(m.id);
		msgs.push(m);
	}
	await post('/api/conversations/put', { docs: [{ id: synthetic, name: 'zz-observability', lastModified: Date.now(), currNode: msgs.at(-1).id }] });
	await post('/api/messages/put', { docs: msgs });
	// the summary writer is fixed (no model is loaded in the throwaway stack); what is measured is the size the gauge shows afterwards
	await page.route('**/api/summarize', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ summary: 'Harbours, beekeeping and volcanoes were discussed; the notes are kept in files.', model: 'scripted', prompt_tokens: 0, wall_ms: 1 }) }));
	await page.route('**/slots*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 0, is_processing: true, n_ctx: 32768 }]) }));
	await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, synthetic);
	await page.waitForTimeout(5000);
	await box.click();
	await box.fill('/compact');
	await page.keyboard.press('Enter');
	let node;
	for (let i = 0; i < 120 && !node; i++) {
		await page.waitForTimeout(2000);
		node = (await get('/api/messages')).find((m) => m.convId === synthetic && m.type === 'compaction' && m.content.trim());
	}
	check('B1: the compaction ran', Boolean(node));
	let stamped;
	for (let i = 0; i < 15 && !stamped; i++) {
		await page.waitForTimeout(2000);
		stamped = (await get('/api/messages')).find((m) => m.id === node?.id)?.timings;
	}
	console.log('        compaction node timings:', JSON.stringify(stamped)?.slice(0, 160));
	check('B2: the compaction message was given a size although the model was busy', Boolean(stamped) && stamped.prompt_n > 0);
	check('B3: that size is the reduced one, far below the 24,000+ tokens before (estimate)', Boolean(stamped) && stamped.prompt_n < 12000);
	const events = (await get('/api/log?tail=100&conv=' + synthetic)).map((e) => e.kind);
	console.log('        run log for this chat:', events.join(', '));
	check('B4: the run log shows the compaction start, ok, and the estimated size', ['compaction.start', 'compaction.ok', 'compaction.size_estimated'].every((k) => events.includes(k)));
} finally {
	await app.close();
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
	}
	if (synthetic) fs.rmSync((await get(`/api/memory?conv=${synthetic}`)).chatDir, { recursive: true, force: true });
	if (!(await post('/api/workspace', { path: previous || null })).ok) throw new Error('restoring the opened folder failed: the owner\'s store may still point at a test folder');
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log('restored: workspace =', (await get('/api/workspace/remembered')).path, '|', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
