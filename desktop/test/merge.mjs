// The Claude merge wired into the app, in the real app, with the model and the summary writer scripted and a throwaway
// store (new code, fake `claude`) answering /api/episodes*. Run: node test/merge.mjs on | off
//   on : /compact starts from the merged notes, saves episode 3, asks for a merge WITH allowExternal, and the merge covers 3.
//   off: the same chat compacts from its own notes and no merge is requested (control).
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const mode = process.argv[2] === 'off' ? 'off' : 'on';
const dir = path.resolve(import.meta.dirname, '..');
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const get = async (p) => (await fetch(STORE + p)).json();
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const convId = crypto.randomUUID();

const child = spawn('uv', ['run', '--project', path.join(dir, '../store'), 'python', path.join(import.meta.dirname, 'merge_store.py'), convId], { stdio: ['ignore', 'pipe', 'inherit'] });
const [port, base] = await new Promise((resolve, reject) => {
	let text = '';
	child.stdout.on('data', (d) => { text += d; const m = text.match(/READY (\d+) (.+)\n/); if (m) resolve([m[1], m[2]]); });
	child.on('exit', () => reject(new Error('merge store exited')));
});
const TEST_STORE = `http://127.0.0.1:${port}`;

const msgs = [{ id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 }];
let t = Date.now() - 9e5;
const add = (role, content, type = 'text') => {
	const prev = msgs.at(-1);
	const m = { id: crypto.randomUUID(), convId, role, type, content, extra: [], parent: prev.id, children: [], timestamp: (t += 1000) };
	prev.children.push(m.id);
	msgs.push(m);
};
for (let i = 0; i < 2; i++) add(i % 2 ? 'assistant' : 'user', `early talk ${i}`);
add('user', 'NOTES-ONE-OWN', 'compaction');
for (let i = 0; i < 2; i++) add(i % 2 ? 'assistant' : 'user', `middle talk ${i}`);
add('user', 'NOTES-TWO-OWN', 'compaction');
for (let i = 0; i < 14; i++) add(i % 2 ? 'assistant' : 'user', `recent talk ${i} about harbours and tides`);
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-merge-test', lastModified: Date.now(), currNode: msgs.at(-1).id }] });
await post('/api/messages/put', { docs: msgs });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const mergeCalls = [];
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	// the app keeps its settings in the store's prefs file (services/app-storage.ts), not in the browser
	const prefs = (await get('/api/prefs')).items ?? {};
	const c = JSON.parse(prefs['Margin.config'] || '{}');
	c.compactionMergeWithClaude = mode === 'on';
	c.toolApproval = 'all';
	await post('/api/prefs', { key: 'Margin.config', value: JSON.stringify(c) });
	await page.route('**/api/episodes**', async (route) => {
		const req = route.request();
		const url = new URL(req.url());
		if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
		if (req.method() === 'POST' && url.pathname.endsWith('/consolidate')) mergeCalls.push(JSON.parse(req.postData() || '{}'));
		const answer = await fetch(TEST_STORE + url.pathname + url.search, { method: req.method(), headers: req.method() === 'POST' ? { 'content-type': 'application/json' } : {}, body: req.method() === 'POST' ? req.postData() : undefined });
		await route.fulfill({ status: answer.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: await answer.text() });
	});
	await page.route('**/api/summarize', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ summary: 'THIRD-SEGMENT-SUMMARY about harbours.', model: 'scripted', prompt_tokens: 0, wall_ms: 1 }) }));
	await page.route('**/v1/chat/completions', async (route) => {
		let body = {};
		try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		return route.continue();
	});
	await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, convId);
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('/compact');
	await page.keyboard.press('Enter');

	let node;
	for (let i = 0; i < 40 && !node; i++) {
		await page.waitForTimeout(1000);
		node = (await get('/api/messages')).find((m) => m.convId === convId && m.type === 'compaction' && m.content.includes('THIRD-SEGMENT-SUMMARY'));
	}
	await page.waitForTimeout(4000);
	check('1: the third compaction ran and stored its notes', Boolean(node));
	const content = node?.content ?? '';
	console.log('        notes start:', content.slice(0, 120).replace(/\n/g, ' '));
	const folder = path.join(base, 'chats', convId, 'episodes');
	check('2: episode 3 was saved as files', fs.existsSync(path.join(folder, 'episode-03.summary.md')));
	if (mode === 'on') {
		check('3: the notes start from Claude\'s merge', content.startsWith('MERGED-NOTES-XYZ'));
		check('4: the notes keep the new segment after it', content.includes('THIRD-SEGMENT-SUMMARY'));
		check('5: the chat\'s own cumulative notes were not used', !content.includes('NOTES-TWO-OWN'));
		check('6: a merge was requested once, saying the person agreed', mergeCalls.length === 1 && mergeCalls[0].allowExternal === true && mergeCalls[0].convId === convId);
		let covered = false;
		for (let i = 0; i < 30 && !covered; i++) {
			await page.waitForTimeout(1000);
			const f = path.join(folder, 'consolidated.md');
			covered = fs.existsSync(f) && fs.readFileSync(f, 'utf8').startsWith('<!-- covers: 3 -->');
		}
		check('7: the merge ran and now covers 3 episodes', covered);
		const log = (await get('/api/log?tail=100&kind=compaction.merge')).map((e) => e.kind);
		check('8: the run log shows the merged notes were used and a merge asked for', log.includes('compaction.merged_notes') && log.includes('compaction.merge_requested'));
	} else {
		check('3: the notes start from the chat\'s own notes (control)', content.includes('NOTES-TWO-OWN'));
		check('4: the merge was not used', !content.includes('MERGED-NOTES-XYZ'));
		check('5: no merge was requested', mergeCalls.length === 0);
	}
} finally {
	await app.close();
	child.kill('SIGTERM');
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
	fs.rmSync(base, { recursive: true, force: true });
	fs.rmSync(path.join(dataDir(), 'chats', convId), { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
