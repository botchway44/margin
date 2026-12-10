// A reload in the middle of a long run does not redo the mid-run summary (memory v2 slice 8). The real app, the real tool server and a THROWAWAY
// store; only the model is scripted (14 file reads of ~20,000 characters, then "ALL DONE") and the summary writer answers a fixed text.
// Flow, at 1440 and at 390 wide: the run passes the auto-compact point, a summary is written (and saved on the chat's record), the next model call
// is held (the run is "in the middle"), the page is reloaded, and the person sends "continue".
// Expected: the stored chat's `midRun` holds the summary before the reload (small); after the reload the UI's Continue branches from the reply's first tool
// result, so the saved summary (of steps on the old branch) is NOT applied and is dropped from the record, and the stub model received exactly ONE
// summary request in total. The reuse itself (same summary, zero extra requests, same bytes) is tested in tests/unit/midrun-reload.test.ts.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'midrun-reload-proj-'));
const lines = [];
for (let i = 1; i <= 6000; i++) lines.push(`L${String(i).padStart(5, '0')} ${'abcdefghij'.repeat(4)}`);
fs.writeFileSync(path.join(proj, 'big.txt'), lines.join('\n') + '\n');
const PER = 450;
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const existing = new Set((await get('/api/conversations')).map((c) => c.id));

async function scenario(page, width) {
	const requests = [];
	const summaries = [];
	let phase = 'before'; // before the reload | after it
	let release = null;
	const held = new Promise((r) => { release = r; });
	let holdAt = -1;

	await page.unroute('**/v1/chat/completions').catch(() => {});
	await page.unroute('**/api/summarize').catch(() => {});
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		const messages = body.messages ?? [];
		requests.push({ messages, phase });
		const n = requests.filter((r) => r.phase === 'before').length;
		const hasSummary = messages.some((x) => typeof x.content === 'string' && x.content.includes('MIDRUN-SUMMARY-TEXT'));
		if (phase === 'before' && hasSummary && holdAt < 0) holdAt = requests.length; // the first request that carries the summary is held: the run is in the middle
		if (phase === 'before' && holdAt === requests.length) { await held; return route.abort(); }
		const done = phase === 'after';
		const start = (n - 1) * PER + 1;
		const call = { index: 0, id: `call_${width}_${n}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: path.join(proj, 'big.txt'), start_line: start, end_line: start + PER - 1 }) } };
		const delta = done ? { role: 'assistant', content: 'ALL DONE' } : { role: 'assistant', content: '', tool_calls: [call] };
		await route.fulfill({
			status: 200,
			headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
			body: chunk({ choices: [{ index: 0, delta, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: done ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }, timings: { prompt_n: 100, predicted_n: 20, prompt_ms: 10, predicted_ms: 10 } }) + 'data: [DONE]\n\n'
		});
	});
	await page.route('**/api/summarize', async (route) => {
		summaries.push(1);
		await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ summary: 'MIDRUN-SUMMARY-TEXT: the file was read in ranges; earlier ranges are done.', model: 'scripted', prompt_tokens: 0, wall_ms: 1 }) });
	});

	await page.setViewportSize({ width, height: width < 700 ? 800 : 900 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); }); // a fresh load: the phone's menu drawer is closed
	await page.waitForTimeout(3000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Read big.txt in ranges until you have read a lot of it.');
	await page.getByRole('button', { name: 'Send' }).click(); // Enter is a new line on a phone
	for (let i = 0; i < 240 && holdAt < 0; i++) {
		await page.waitForTimeout(1000);
		if (process.env.SHOT && i === 15) await page.screenshot({ path: process.env.SHOT }).catch(() => {});
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
	}
	check(`${width}: the run passed the auto-compact point and held at a request that carries the summary`, holdAt > 0);
	await page.waitForTimeout(1500);
	const conv = (await get('/api/conversations')).find((c) => !existing.has(c.id) && c.midRun);
	check(`${width}: the chat's record holds the saved summary before the reload`, Boolean(conv?.midRun?.compaction?.summary?.includes('MIDRUN-SUMMARY-TEXT')));
	check(`${width}: the saved record is small`, JSON.stringify(conv?.midRun ?? {}).length < 30000);
	const heldRequest = requests[holdAt - 1].messages;
	const summariesBefore = summaries.length;

	phase = 'after';
	await page.reload();
	await page.waitForTimeout(4000);
	release();
	// the person resumes the run with the message's Continue action (a new message would first run the ordinary compaction, which is another path)
	const cont = page.getByRole('button', { name: 'Continue', exact: true });
	await cont.last().hover().catch(() => {});
	if (process.env.DEBUG_MIDRUN) console.log('continue buttons:', await cont.count(), 'all buttons:', (await page.getByRole('button').allInnerTexts()).slice(0, 40).join('|'));
	await cont.last().click({ timeout: 10000 }).catch((e) => console.log('no continue button', String(e).slice(0, 100)));
	for (let i = 0; i < 60 && !requests.some((r) => r.phase === 'after'); i++) {
		await page.waitForTimeout(1000);
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
	}
	await page.waitForTimeout(3000);
	const after = requests.find((r) => r.phase === 'after')?.messages ?? [];
	const carries = (m) => m.some((x) => typeof x.content === 'string' && x.content.includes('MIDRUN-SUMMARY-TEXT'));
	console.log(`        ${width}: summaries before reload ${summariesBefore}, in total ${summaries.length}; held request ${heldRequest.length} messages, first after ${after.length}`);
	if (process.env.DEBUG_MIDRUN) for (const [name, ms] of [['held', heldRequest], ['after', after]]) console.log(name, ms.map((m) => `${m.role}:${String(m.content).length}:${String(m.content).slice(0, 60).replace(/\n/g, ' ')}`));
	if (process.env.DEBUG_MIDRUN) console.log((await get('/api/log?tail=100&kind=compaction.midrun')).map((e) => e.kind));
	check(`${width}: a request was sent after the reload`, after.length > 0);
	// The Continue action continues from the first tool result of the reply (it branches there), so the run after it is NOT the run that was saved:
	// the saved summary describes steps that are not on the new branch, and must not be used.
	check(`${width}: the continued run is on another branch, so the old summary is not applied to it`, !carries(after));
	check(`${width}: the stub model received no new summary request (still ${summariesBefore}, in total ${summaries.length})`, summaries.length === summariesBefore && summariesBefore === 1);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	check(`${width}: no horizontal overflow`, overflow);
	await page.waitForTimeout(2000);
	const cleared = (await get('/api/conversations')).find((c) => !existing.has(c.id));
	check(`${width}: the saved summary of the other branch is gone from the record, not left to be reused`, !cleared?.midRun?.compaction);
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
	}
}

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await post('/api/prefs', { key: 'Margin.config', value: JSON.stringify({ enableContinueGeneration: true }) });
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	await page.waitForTimeout(5000);
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	for (const width of (process.env.WIDTHS ?? '1440,390').split(',').map(Number)) await scenario(page, width);
} finally {
	await app.close();
	fs.rmSync(proj, { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
