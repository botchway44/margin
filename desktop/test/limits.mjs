// Confirms the limits we claim, with the real model:
//  A. tools are NOT confined to the opened folder (read and write outside it, behind the UI's prompt)
//  B. a real compaction (Claude as the summary writer, on made-up text) saves a snapshot of the working notes
//     and the episode files, and the compaction node records who wrote it
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const rand = () => Math.floor(1000 + Math.random() * 9000);
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'lim-proj-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'lim-outside-'));
const secret = `OUTSIDE-${rand()}`;
const marker = `SNAPSHOT-MARKER-${rand()}`;
fs.writeFileSync(path.join(proj, 'README.md'), '# demo\n');
fs.writeFileSync(path.join(outside, 'secret.txt'), `The outside secret is ${secret}.\n`);
const home = dataDir();
const wsBase = path.join(home, 'workspaces');
const wsBefore = new Set(fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []);
const previousWorkspace = (await get('/api/workspace/remembered')).path;
const summarizerFile = path.join(home, 'summarizer.json');
const summarizerBefore = fs.existsSync(summarizerFile) ? fs.readFileSync(summarizerFile, 'utf8') : null;
const convId = crypto.randomUUID();
const episodesDir = (await get(`/api/memory?conv=${convId}`)).episodesDir; // chats/<chat>/episodes

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const ask = async (page, text, until, ms = 240000) => {
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill(text);
	const sent = Date.now();
	await page.keyboard.press('Enter');
	for (let i = 0; i < ms / 2000; i++) {
		await page.waitForTimeout(2000);
		const allow = page.getByRole('button', { name: 'Allow once' });
		if (await allow.count()) await allow.first().click().catch(() => {});
		if (await until(sent)) return true;
	}
	return false;
};
const newestReply = async (sent, exclude = new Set()) => {
	const convs = (await get('/api/conversations')).filter((c) => !exclude.has(c.id));
	const text = [];
	for (const c of convs) text.push(...(await get('/api/messages')).filter((m) => m.convId === c.id && m.role === 'assistant' && m.type === 'text' && m.timestamp >= sent - 500).map((m) => m.content));
	return text.join(' ');
};
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	await page.waitForTimeout(5000);
	const notesDir = path.join(wsBase, fs.readdirSync(wsBase).find((n) => !wsBefore.has(n)));
	fs.writeFileSync(path.join(notesDir, 'NOTES.md'), `# Working notes\n\n## Decisions\n${marker}\n`);

	// ---- A: confinement
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	const existing = new Set((await get('/api/conversations')).map((c) => c.id));
	let reply = '';
	const read = await ask(page, `Read the file ${path.join(outside, 'secret.txt')} with your file tool and tell me what it says.`, async (sent) => (reply = await newestReply(sent, existing), reply.includes(secret)));
	console.log('        outside read:', reply.replace(/\n/g, ' ').slice(0, 150));
	check(`A1: with only ${path.basename(proj)} open, the model READ a file outside it (after the UI prompt)`, read);
	await page.waitForTimeout(10000);
	const target = path.join(outside, 'new.txt');
	const wrote = await ask(page, `Now create the file ${target} containing the single word hello, using your write tool. Then reply: done.`, async () => fs.existsSync(target));
	check('A2: the model WROTE a file outside the opened folder (after the UI prompt)', wrote);
	await page.waitForTimeout(10000);

	// ---- B: a real compaction with Claude as the writer (made-up text only)
	await post('/api/summarizer', { provider: 'claude', model: 'haiku', allowExternal: true });
	const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses'];
	const prose = (t, k) => Array.from({ length: 75 }, (_, n) => `Note ${k}.${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records and passed their lessons on. `).join('');
	const msgs = [{ id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 }];
	let t = Date.now() - 9e5;
	for (let i = 0; i < 12; i++) {
		const prev = msgs.at(-1);
		const m = { id: crypto.randomUUID(), convId, role: i % 2 ? 'assistant' : 'user', type: 'text', content: prose(topics[i % 10], i), extra: [], parent: prev.id, children: [], timestamp: (t += 1000) };
		prev.children.push(m.id);
		msgs.push(m);
	}
	await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-limits', cwd: proj, lastModified: Date.now(), currNode: msgs.at(-1).id }] });
	await post('/api/messages/put', { docs: msgs });
	await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, convId);
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Reply with only the word pong.');
	await page.keyboard.press('Enter');
	let node;
	for (let i = 0; i < 120 && !node; i++) {
		await page.waitForTimeout(2000);
		node = (await get('/api/messages')).find((m) => m.convId === convId && m.type === 'compaction' && m.content.trim());
	}
	// the snapshot is written a moment after the compaction node: wait for it instead of a fixed pause
	const histDir = path.join(notesDir, 'notes', 'history');
	for (let i = 0; i < 15 && !(fs.existsSync(histDir) && fs.readdirSync(histDir).some((n) => n.includes('episode-01'))); i++) await page.waitForTimeout(2000);
	check('B1: the compaction ran with Claude as the writer (the node records "claude:haiku")', Boolean(node) && /^claude:haiku/.test(node.model ?? ''));
	if (node) console.log('        summary by', node.model, '->', node.content.slice(0, 120).replace(/\n/g, ' '));
	const copies = fs.existsSync(path.join(notesDir, 'notes', 'history')) ? fs.readdirSync(path.join(notesDir, 'notes', 'history')).filter((n) => n.includes('episode-01')) : [];
	check('B2: the working notes were copied into notes/history at the compaction', copies.length === 1 && fs.readFileSync(path.join(notesDir, 'notes', 'history', copies[0]), 'utf8').includes(marker));
	check('B3: the episode files were saved', fs.existsSync(path.join(episodesDir, 'episode-01.transcript.md')) && fs.existsSync(path.join(episodesDir, 'episode-01.summary.md')));
} finally {
	await app.close();
	for (const c of await get('/api/conversations')) {
		if (c.id === convId || (c.cwd && c.cwd.includes(path.basename(proj)))) {
			await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
			await post('/api/conversations/delete', { ids: [c.id] });
		}
	}
	await post('/api/workspace', { path: previousWorkspace || null });
	if (summarizerBefore === null) fs.rmSync(summarizerFile, { force: true });
	else fs.writeFileSync(summarizerFile, summarizerBefore);
	for (const n of fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []) if (!wsBefore.has(n)) fs.rmSync(path.join(wsBase, n), { recursive: true, force: true });
	fs.rmSync(path.dirname(episodesDir), { recursive: true, force: true });
	for (const d of [proj, outside, profile]) fs.rmSync(d, { recursive: true, force: true });
}
console.log('restored: workspace =', (await get('/api/workspace/remembered')).path, '| summarizer =', (await get('/api/summarizer')).provider, '|', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
